import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { Body, Eyebrow, Headline, PrimaryButton, Tray } from '@/components/onboarding/Tray';
import { fontFamily } from '@/constants/tokens';
import { useAuth } from '@/context/AuthContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Alert,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import {
    fetchProfile,
    isUsernameAvailable,
    updateProfile,
    uploadAvatar,
} from '@/lib/api/user';
import { nextRoute } from '@/lib/onboarding/flow';
import { normalizeMemberId } from '@/shared/memberId';
import {
    MAX_USERNAME,
    MIN_USERNAME,
    canSubmitProfile,
    normalizeUsername,
    suggestUsernameBase,
    type UsernameStatus,
} from '@/lib/onboarding/username';

const GOLD = '#E8D200';
const CARD_BG = 'rgba(40,40,40,0.85)';
const BORDER = 'rgba(255,255,255,0.08)';

const NEXT_SCREEN = nextRoute('/onboarding-profile')!;

/**
 * Step 2 — You. The member card is the live preview: the name is written onto
 * it as it is typed, which is the screen showing why the name matters instead
 * of saying so.
 *
 * The invite code is asked here and only here (it used to be asked up to
 * three times: the email form, this screen, and the finale). It is one quiet
 * link, because most people do not have one.
 */
export default function OnboardingProfileScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const { session } = useAuth();
    const card = useOnboardingCard();
    // Already onboarded but missing name/username (resumeOnboardingRoute sent
    // them here): finish the profile and go straight back to the app.
    const mustFinish = !!session?.user?.user_metadata?.onboarding_complete;

    const [displayName, setDisplayName] = useState('');
    const [username, setUsername] = useState('');
    const [avatarUri, setAvatarUri] = useState<string | null>(null);
    const [avatarChanged, setAvatarChanged] = useState(false);
    const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>('idle');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const checkSeq = useRef(0);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // The step is being enforced: there is nowhere to go back to.
    const { lockBack, patch } = card;
    useEffect(() => {
        if (!mustFinish) return;
        lockBack(true);
        return () => lockBack(false);
    }, [mustFinish, lockBack]);

    // The card shows what is in the fields, as it is typed.
    useEffect(() => { patch({ name: displayName.trim(), handle: username }); }, [displayName, username, patch]);

    // ── Prefill from existing profile / OAuth metadata ────────────────────────
    useEffect(() => {
        (async () => {
            const meta = session?.user?.user_metadata ?? {};
            const metaName: string | undefined = meta.full_name ?? meta.name;
            const email: string | undefined = session?.user?.email ?? undefined;

            const profile = await fetchProfile();
            const initialName = (profile?.display_name ?? metaName ?? '').trim();
            setDisplayName(initialName);
            if (profile?.avatar_url) setAvatarUri(profile.avatar_url);

            if (profile?.username) {
                setUsername(profile.username);
                setUsernameStatus('available'); // their own handle
            } else {
                // Auto-suggest from name, falling back to the email local-part
                const base = suggestUsernameBase(initialName, email);
                if (base.length >= MIN_USERNAME) {
                    await suggestUsername(base);
                }
            }
        })();

        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Picks a free handle close to `base`, appending digits on collision.
    async function suggestUsername(base: string) {
        const trimmed = base.slice(0, MAX_USERNAME);
        const { available } = await isUsernameAvailable(trimmed);
        if (available) {
            setUsername(trimmed);
            setUsernameStatus('available');
            return;
        }
        const suffixed = `${trimmed.slice(0, MAX_USERNAME - 3)}${Math.floor(100 + Math.random() * 900)}`;
        const second = await isUsernameAvailable(suffixed);
        setUsername(suffixed);
        setUsernameStatus(second.available ? 'available' : 'idle');
    }

    // ── Live username availability (debounced) ────────────────────────────────
    function onChangeUsername(raw: string) {
        const next = normalizeUsername(raw);
        setUsername(next);
        setError(null);

        if (debounceRef.current) clearTimeout(debounceRef.current);

        if (next.length < MIN_USERNAME) {
            setUsernameStatus(next.length === 0 ? 'idle' : 'invalid');
            return;
        }

        setUsernameStatus('checking');
        const seq = ++checkSeq.current;
        debounceRef.current = setTimeout(async () => {
            const { available, error: checkErr } = await isUsernameAvailable(next);
            if (seq !== checkSeq.current) return; // a newer keystroke superseded us
            if (checkErr) { setUsernameStatus('idle'); return; }
            setUsernameStatus(available ? 'available' : 'taken');
        }, 400);
    }

    const trimmedName = displayName.trim();
    const canContinue = canSubmitProfile(displayName, username, usernameStatus) && !saving;

    // ── Avatar picker ─────────────────────────────────────────────────────────
    async function pickImage(source: 'library' | 'camera') {
        try {
            const perm =
                source === 'camera'
                    ? await ImagePicker.requestCameraPermissionsAsync()
                    : await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (perm.status !== 'granted') {
                Alert.alert(
                    t('onboarding:profile.photo.permissionTitle'),
                    source === 'camera'
                        ? t('onboarding:profile.photo.cameraDenied')
                        : t('onboarding:profile.photo.libraryDenied'),
                );
                return;
            }

            // On Android, allowsEditing opens a separate crop Activity that can
            // destroy the RN Activity (losing state). Keep editing iOS-only.
            const allowsEditing = Platform.OS !== 'android';
            const result =
                source === 'camera'
                    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing, aspect: [1, 1], quality: 0.8 })
                    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing, aspect: [1, 1], quality: 0.8 });

            if (!result.canceled && result.assets[0]) {
                setAvatarUri(result.assets[0].uri);
                setAvatarChanged(true);
            }
        } catch (e) {
            console.warn('[OnboardingProfile] Image picker error:', e);
            Alert.alert(t('onboarding:profile.photo.errorTitle'), t('onboarding:profile.photo.errorBody'));
        }
    }

    function showPhotoOptions() {
        Alert.alert(t('onboarding:profile.photo.title'), t('onboarding:profile.photo.message'), [
            { text: t('onboarding:profile.photo.take'), onPress: () => pickImage('camera') },
            { text: t('onboarding:profile.photo.library'), onPress: () => pickImage('library') },
            ...(avatarUri
                ? [{ text: t('onboarding:profile.photo.remove'), style: 'destructive' as const, onPress: () => { setAvatarUri(null); setAvatarChanged(true); } }]
                : []),
            { text: t('common:actions.cancel'), style: 'cancel' },
        ]);
    }

    // ── Invite code ───────────────────────────────────────────────────────────
    // The one place it is asked. Hidden entirely once a code is already
    // captured (an invite link wrote the same slot), and when this step is only
    // here to finish a profile. Collapsed to a link until they tap it.
    const [inviteCode, setInviteCode] = useState('');
    const [askInvite, setAskInvite] = useState(false);
    const [inviteOpen, setInviteOpen] = useState(false);

    useEffect(() => {
        AsyncStorage.getItem('pending_referral_code')
            .then(code => setAskInvite(!code && !mustFinish))
            .catch(() => setAskInvite(true));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Continue ──────────────────────────────────────────────────────────────
    async function handleContinue() {
        if (!canContinue) return;
        setSaving(true);
        setError(null);
        try {
            const updates: Parameters<typeof updateProfile>[0] = {
                display_name: trimmedName,
                username,
            };

            // Only re-upload when the user picked a new local image. A remote
            // OAuth avatar prefilled into avatarUri is already persisted.
            if (avatarChanged) {
                if (avatarUri) {
                    const { url, error: uploadErr } = await uploadAvatar(avatarUri);
                    if (uploadErr) {
                        setError(uploadErr);
                        setSaving(false);
                        return;
                    }
                    updates.avatar_url = url;
                } else {
                    updates.avatar_url = null;
                }
            }

            const { error: saveErr } = await updateProfile(updates);
            if (saveErr) {
                // Unique-violation backstop: the handle was claimed mid-flow.
                const taken = /duplicate|unique/i.test(saveErr);
                setError(taken ? t('onboarding:profile.errors.justTaken') : saveErr);
                if (taken) setUsernameStatus('taken');
                setSaving(false);
                return;
            }

            // Stash for the finale, the one screen that can apply it
            // (process_referral needs a session). Never clears an existing
            // code — the field is only shown when there wasn't one.
            const code = normalizeMemberId(inviteCode);
            if (code) await AsyncStorage.setItem('pending_referral_code', code).catch(() => {});

            if (mustFinish) router.replace('/(tabs)');
            else router.push(NEXT_SCREEN);
        } catch (e: any) {
            setError(e?.message ?? t('onboarding:profile.errors.generic'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <Tray
            footer={
                <PrimaryButton
                    label={t('onboarding:profile.continue')}
                    onPress={handleContinue}
                    disabled={!canContinue}
                    busy={saving}
                />
            }
        >
            <Eyebrow>{t('onboarding:profile.eyebrow')}</Eyebrow>
            <Headline i18nKey="onboarding:profile.headline" />
            <Body>{t('onboarding:profile.body')}</Body>

            {/* Display name */}
            <View style={styles.fieldBlock}>
                <Text style={styles.label}>{t('onboarding:profile.displayName.label')}</Text>
                <TextInput
                    style={styles.input}
                    value={displayName}
                    onChangeText={(text) => { setDisplayName(text); setError(null); }}
                    placeholder={t('onboarding:profile.displayName.placeholder')}
                    placeholderTextColor="rgba(255,255,255,0.25)"
                    autoCapitalize="words"
                    maxLength={40}
                    returnKeyType="next"
                />
            </View>

            {/* Username */}
            <View style={styles.fieldBlock}>
                <Text style={styles.label}>{t('onboarding:profile.username.label')}</Text>
                <View style={styles.usernameRow}>
                    <Text style={styles.atSign}>@</Text>
                    <TextInput
                        style={styles.usernameInput}
                        value={username}
                        onChangeText={onChangeUsername}
                        placeholder={t('onboarding:profile.username.placeholder')}
                        placeholderTextColor="rgba(255,255,255,0.25)"
                        autoCapitalize="none"
                        autoCorrect={false}
                        maxLength={MAX_USERNAME}
                        returnKeyType="done"
                    />
                    <View style={styles.usernameStatus}>
                        {usernameStatus === 'checking' && <ActivityIndicator size="small" color="rgba(255,255,255,0.5)" />}
                        {usernameStatus === 'available' && <Ionicons name="checkmark-circle" size={20} color={GOLD} />}
                        {usernameStatus === 'taken' && <Ionicons name="close-circle" size={20} color="#ff6b6b" />}
                    </View>
                </View>
                <Text style={styles.helper}>
                    {usernameStatus === 'taken'
                        ? t('onboarding:profile.username.taken')
                        : usernameStatus === 'invalid'
                            ? t('onboarding:profile.username.invalid', { min: MIN_USERNAME })
                            : t('onboarding:profile.username.rules')}
                </Text>
            </View>

            {/* Photo — optional, so it is a row, not a hero */}
            <Pressable style={styles.photoRow} onPress={showPhotoOptions} accessibilityRole="button">
                {avatarUri ? (
                    <Image key={avatarUri} source={{ uri: avatarUri }} style={styles.avatar} contentFit="cover" />
                ) : (
                    <View style={[styles.avatar, styles.avatarPlaceholder]}>
                        <Ionicons name="camera" size={16} color="rgba(255,255,255,0.55)" />
                    </View>
                )}
                <Text style={styles.photoLabel}>{t('onboarding:profile.avatarHint')}</Text>
            </Pressable>

            {askInvite && (
                inviteOpen ? (
                    <View style={styles.fieldBlock}>
                        <Text style={styles.label}>{t('onboarding:profile.invite.label')}</Text>
                        <TextInput
                            style={[styles.input, styles.inviteInput]}
                            value={inviteCode}
                            onChangeText={text => setInviteCode(text.toUpperCase())}
                            placeholder={t('onboarding:profile.invite.placeholder')}
                            placeholderTextColor="rgba(255,255,255,0.25)"
                            autoCapitalize="characters"
                            autoCorrect={false}
                            autoFocus
                            // Vanity creator codes run to 10 chars.
                            maxLength={10}
                        />
                        <Text style={styles.helper}>{t('onboarding:profile.invite.helper')}</Text>
                    </View>
                ) : (
                    <Pressable onPress={() => setInviteOpen(true)} hitSlop={8} style={styles.inviteLink} accessibilityRole="button">
                        <Text style={styles.inviteLinkText}>{t('onboarding:profile.invite.ask')}</Text>
                    </Pressable>
                )
            )}

            {error && (
                <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{error}</Text>
                </View>
            )}
        </Tray>
    );
}

const styles = StyleSheet.create({
    fieldBlock: { marginBottom: 14 },
    label: {
        color: 'rgba(255,255,255,0.55)',
        fontSize: 12,
        fontFamily: fontFamily.medium,
        fontWeight: '500',
        letterSpacing: 0.4,
        marginBottom: 7,
        marginLeft: 4,
    },
    input: {
        height: 50,
        borderRadius: 14,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        paddingHorizontal: 16,
        color: '#F2F2F2',
        fontSize: 16,
        fontFamily: fontFamily.regular,
    },
    usernameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 50,
        borderRadius: 14,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        paddingHorizontal: 16,
    },
    atSign: { color: 'rgba(255,255,255,0.4)', fontSize: 16, fontFamily: fontFamily.regular, marginRight: 2 },
    usernameInput: { flex: 1, color: '#F2F2F2', fontSize: 16, fontFamily: fontFamily.regular, paddingVertical: 0 },
    usernameStatus: { width: 24, alignItems: 'center', justifyContent: 'center' },
    helper: { color: 'rgba(255,255,255,0.3)', fontSize: 12, fontFamily: fontFamily.regular, marginTop: 6, marginLeft: 4 },
    photoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4, marginBottom: 10 },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: CARD_BG },
    avatarPlaceholder: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BORDER },
    photoLabel: { color: 'rgba(255,255,255,0.45)', fontSize: 13.5, fontFamily: fontFamily.light },
    inviteInput: { letterSpacing: 2, textAlign: 'center' },
    inviteLink: { alignSelf: 'flex-start', paddingVertical: 6, marginBottom: 6 },
    inviteLinkText: { color: GOLD, fontSize: 13.5, fontFamily: fontFamily.medium, fontWeight: '500' },
    errorBox: {
        backgroundColor: 'rgba(255,60,60,0.08)',
        borderWidth: 1,
        borderColor: 'rgba(255,60,60,0.25)',
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        marginTop: 4,
    },
    errorText: { color: '#ff6b6b', fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center', lineHeight: 18 },
});
