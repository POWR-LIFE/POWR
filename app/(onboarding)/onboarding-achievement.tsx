import AlwaysHeadsUp from '@/components/onboarding/AlwaysHeadsUp';
import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { Eyebrow, Headline, PrimaryButton, Tray } from '@/components/onboarding/Tray';
import { getLevelInfo } from '@/constants/levels';
import { fontFamily } from '@/constants/tokens';
import { useAuth } from '@/context/AuthContext';
import { sendWelcomeEmail } from '@/lib/api/email';
import { fetchPointsSummary } from '@/lib/api/points';
import { autoCheckInPlainKey, firstName } from '@/lib/onboarding/card';
import { clipboardMayHoldCode, readInviteCodeFromClipboard } from '@/lib/social/inviteCodePaste';
import { supabase } from '@/lib/supabase';
import { formatMemberId } from '@/shared/memberId';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

const GOLD = '#E8D200';

/**
 * The finish. A recap of what they switched on — their gym by name, their real
 * total, and (on iPhone, with Always on) a heads-up about the prompt iOS shows
 * by itself a few days later. That prompt is where a third of the members who
 * granted Always dropped back, and until now nothing in the app prepared them
 * for it.
 *
 * It used to be a ring under a fixed headline ("7 days already locked in",
 * even on day one), a fixed "+20 POWR", and a third ask for the invite code.
 * The invite code is asked once now, on the profile step. It is still APPLIED
 * here, because this is where the account is marked complete — and if the
 * code turns out to be wrong, this is where they get to fix it.
 */
export default function OnboardingAchievementScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const { markOnboardingComplete } = useAuth();
    const card = useOnboardingCard();
    const { settleBalance } = card;
    const state = card.state;
    const params = useLocalSearchParams<{ streakDays?: string; totalSessions?: string; activeDays?: string }>();

    const [inviteCode, setInviteCode] = useState('');
    // One-tap paste — see lib/social/inviteCodePaste.ts for why. Presence is
    // checked up front (no prompt); the read happens on the tap.
    const [canPaste, setCanPaste] = useState(false);
    useEffect(() => { clipboardMayHoldCode(Clipboard).then(setCanPaste); }, []);
    const pasteCode = async () => {
        const c = await readInviteCodeFromClipboard(Clipboard);
        if (c) setInviteCode(c);
        else Alert.alert(t('onboarding:achievement.paste.emptyTitle'), t('onboarding:achievement.paste.emptyBody'));
    };
    // A code captured upstream (invite link or the profile step) gets a
    // one-line receipt here. `fixing` opens an editable field when an apply
    // comes back invalid — the one case they must retype.
    const [carriedCode, setCarriedCode] = useState('');
    const [fixing, setFixing] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        AsyncStorage.getItem('pending_referral_code')
            .then(deepCode => {
                if (deepCode) {
                    setInviteCode(deepCode.toUpperCase());
                    setCarriedCode(deepCode.toUpperCase());
                }
            })
            .catch(() => {});
    }, []);

    // Their real total, from the ledger — and the level it puts them on.
    const [totalEarned, setTotalEarned] = useState<number | null>(null);
    useEffect(() => {
        let alive = true;
        settleBalance().catch(() => {});
        fetchPointsSummary()
            .then(s => { if (alive && Number.isFinite(s.totalEarned)) setTotalEarned(s.totalEarned); })
            .catch(() => {});
        return () => { alive = false; };
    }, [settleBalance]);

    // Parse sync results from route params (0 = skipped / no data)
    const streakDays = parseInt(params.streakDays ?? '0', 10) || 0;
    const activeDays = parseInt(params.activeDays ?? '0', 10) || 0;

    const level = getLevelInfo(Math.max(totalEarned ?? 0, state.balance));
    const toNext = Math.max(0, level.xpForLevel - level.xpIntoLevel);
    const levelPct = level.xpForLevel > 0 ? Math.min(1, level.xpIntoLevel / level.xpForLevel) : 1;

    const name = firstName(state.name);
    const autoPlainKey = autoCheckInPlainKey(state);
    const autoTone: 'ok' | 'wait' | 'none' = state.location === 'off' ? 'none' : state.auto === 'on' ? 'ok' : state.auto === 'later' ? 'wait' : 'none';
    const healthDays = Math.max(streakDays, activeDays, state.streak);
    // iOS asks again by itself; Android does not.
    const showHeadsUp = Platform.OS === 'ios' && state.auto === 'on';

    const onGo = async () => {
        if (submitting) return;
        setSubmitting(true);
        try {
            // Retry once on failure — network blip at this step would send the user
            // back through the whole onboarding flow on next launch.
            let { error } = await markOnboardingComplete();
            if (error) ({ error } = await markOnboardingComplete());
            // Send the value-led welcome email (idempotent server-side, so a
            // retry here never double-sends). Fire-and-forget — never block the
            // user from entering the app on an email hiccup.
            sendWelcomeEmail().catch((e) => console.warn('Welcome email failed', e));
            // Process referral: a retyped code takes priority, else the stored one
            const deepCode = await AsyncStorage.getItem('pending_referral_code').catch(() => null);
            const code = inviteCode.trim() || deepCode || null;
            const goHome = () => router.replace('/(tabs)');
            if (!code) { goHome(); return; }

            // This screen is the ONLY place a code can be applied — invites
            // count for first-time signups, nowhere later. So a transport
            // failure gets one retry, and any outcome that leaves the code
            // unapplied keeps the user HERE with the field open, rather than
            // sending them home with a "later" that doesn't exist.
            const applyCode = () => supabase.rpc('process_referral', { p_referral_code: code });
            let { data, error: refErr } = await applyCode();
            if (refErr) ({ data, error: refErr } = await applyCode());
            const result = (data ?? null) as { success?: boolean; error?: string; status?: string } | null;

            const stayAndFix = () => { setInviteCode(code); setFixing(true); };
            const dropCode = async () => {
                await AsyncStorage.removeItem('pending_referral_code').catch(() => {});
                goHome();
            };

            if (!refErr && result?.success) {
                await AsyncStorage.removeItem('pending_referral_code').catch(() => {});
                // Rewards pay on CONVERSION (first verified workout), not at
                // code entry — see referral_conversion_check.
                Alert.alert(
                    t('onboarding:achievement.alerts.applied.title'),
                    t('onboarding:achievement.alerts.applied.body'),
                    [{ text: t('onboarding:achievement.alerts.applied.go'), onPress: goHome }],
                );
                return;
            }

            const reason = refErr ? 'network' : (result?.error ?? 'network');
            switch (reason) {
                case 'invalid_code':
                    Alert.alert(
                        t('onboarding:achievement.alerts.invalid.title'),
                        t('onboarding:achievement.alerts.invalid.body'),
                        [
                            { text: t('onboarding:achievement.alerts.skip'), style: 'cancel', onPress: dropCode },
                            { text: t('onboarding:achievement.alerts.invalid.fix'), onPress: stayAndFix },
                        ],
                    );
                    return;
                case 'self_referral':
                    Alert.alert(t('onboarding:achievement.alerts.title'), t('onboarding:achievement.alerts.selfReferral'), [
                        { text: t('onboarding:achievement.alerts.continue'), onPress: dropCode },
                    ]);
                    return;
                case 'already_referred':
                    Alert.alert(t('onboarding:achievement.alerts.title'), t('onboarding:achievement.alerts.alreadyReferred'), [
                        { text: t('onboarding:achievement.alerts.continue'), onPress: dropCode },
                    ]);
                    return;
                case 'not_authenticated':
                    Alert.alert(t('onboarding:achievement.alerts.title'), t('onboarding:achievement.alerts.notAuthenticated'), [
                        { text: t('onboarding:achievement.alerts.continue'), onPress: goHome },
                    ]);
                    return;
                default:
                    // Transport failure after a retry. The code is still in the
                    // field (and in storage if it came from a link) — let them
                    // try again from here; skipping means it's gone for good.
                    Alert.alert(
                        t('onboarding:achievement.alerts.failed.title'),
                        t('onboarding:achievement.alerts.failed.body'),
                        [
                            { text: t('onboarding:achievement.alerts.skip'), style: 'cancel', onPress: dropCode },
                            { text: t('onboarding:achievement.alerts.failed.retry'), onPress: stayAndFix },
                        ],
                    );
            }
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Tray
            footer={
                <PrimaryButton
                    label={submitting ? t('onboarding:achievement.cta.busy') : t('onboarding:achievement.cta.go')}
                    onPress={onGo}
                    disabled={submitting}
                    testID="finale-go"
                />
            }
        >
            <Eyebrow>{t('onboarding:achievement.banked', { points: state.balance })}</Eyebrow>
            {name
                ? <Headline i18nKey="onboarding:achievement.headlineSet" values={{ name }} />
                : <Headline i18nKey="onboarding:achievement.headlineSetNoName" />}

            {/* Where their total puts them */}
            <View style={styles.level}>
                <View style={styles.levelTrack}>
                    <View style={[styles.levelFill, { width: `${Math.round(levelPct * 100)}%` }]} />
                </View>
                {level.next && (
                    <Text style={styles.levelText}>{t('onboarding:achievement.toNextLevel', { points: toNext, level: level.next.level })}</Text>
                )}
            </View>

            {/* What they switched on */}
            <View style={styles.recap}>
                <RecapRow
                    icon={<Ionicons name="location" size={17} color={GOLD} />}
                    title={state.gymName ?? t('onboarding:achievement.recap.noGym')}
                    status={autoPlainKey ? t(autoPlainKey) : t('onboarding:achievement.recap.autoNotSet')}
                    tone={autoTone}
                    first
                />
                <RecapRow
                    icon={<Ionicons name="heart" size={17} color={GOLD} />}
                    title={Platform.OS === 'ios' ? 'Apple Health' : 'Health Connect'}
                    status={state.health === 'on'
                        ? (healthDays > 0 ? t('onboarding:achievement.recap.healthDays', { count: healthDays }) : t('onboarding:achievement.recap.connected'))
                        : t('onboarding:achievement.recap.notConnected')}
                    tone={state.health === 'on' ? 'ok' : 'none'}
                />
                <RecapRow
                    icon={<Ionicons name="notifications" size={17} color={GOLD} />}
                    title={t('onboarding:achievement.recap.alerts')}
                    status={state.alerts === 'on' ? t('onboarding:card.back.on') : t('onboarding:card.back.off')}
                    tone={state.alerts === 'on' ? 'ok' : 'none'}
                />
            </View>

            {showHeadsUp && (
                <AlwaysHeadsUp
                    title={t('onboarding:achievement.headsUp.title')}
                    body={t('onboarding:achievement.headsUp.body')}
                />
            )}

            {/* Invite code — already given: a receipt. Came back wrong: the field. */}
            {fixing ? (
                <View style={styles.inviteBlock}>
                    <Text style={styles.inviteTitle}>{t('onboarding:achievement.invite.titleFixing')}</Text>
                    <Text style={styles.inviteSub}>{t('onboarding:achievement.invite.subFixing')}</Text>
                    <TextInput
                        style={styles.codeInput}
                        placeholder={t('onboarding:achievement.invite.placeholder')}
                        placeholderTextColor="rgba(255,255,255,0.28)"
                        value={inviteCode}
                        onChangeText={text => setInviteCode(text.toUpperCase())}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        // Vanity creator codes run to 10 chars.
                        maxLength={10}
                    />
                    {canPaste && !inviteCode && (
                        <Pressable onPress={pasteCode} style={({ pressed }) => [styles.pasteLink, pressed && { opacity: 0.7 }]} accessibilityRole="button">
                            <Text style={styles.pasteLinkText}>{t('onboarding:achievement.invite.paste')}</Text>
                        </Pressable>
                    )}
                </View>
            ) : carriedCode ? (
                <View style={styles.inviteReceipt}>
                    <Ionicons name="checkmark-circle" size={15} color={GOLD} />
                    <Text style={styles.inviteReceiptText}>
                        {t('onboarding:achievement.invite.receipt', { code: formatMemberId(carriedCode) })}
                    </Text>
                </View>
            ) : null}
        </Tray>
    );
}

function RecapRow({ icon, title, status, tone, first }: { icon: ReactNode; title: string; status: string; tone: 'ok' | 'wait' | 'none'; first?: boolean }) {
    return (
        <View style={[styles.row, !first && styles.rowRule]}>
            {icon}
            <Text style={styles.rowTitle} numberOfLines={1}>{title}</Text>
            <View style={[styles.dot, tone === 'ok' && { backgroundColor: '#00CC66' }, tone === 'wait' && { backgroundColor: GOLD }]} />
            <Text style={styles.rowStatus} numberOfLines={1}>{status}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    level: { marginBottom: 12 },
    levelTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(232,210,0,0.16)', overflow: 'hidden' },
    levelFill: { height: '100%', borderRadius: 3, backgroundColor: GOLD },
    levelText: { color: 'rgba(255,255,255,0.5)', fontFamily: fontFamily.light, fontSize: 12.5, marginTop: 6 },
    recap: {
        borderRadius: 16,
        backgroundColor: 'rgba(40,40,40,0.85)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        marginBottom: 10,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
    rowRule: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)' },
    rowTitle: { flex: 1, color: '#F2F2F2', fontFamily: fontFamily.regular, fontSize: 15 },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)' },
    rowStatus: { color: 'rgba(255,255,255,0.5)', fontFamily: fontFamily.light, fontSize: 12.5, maxWidth: 150 },
    inviteReceipt: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 4, marginTop: 2 },
    inviteReceiptText: { flex: 1, color: 'rgba(255,255,255,0.68)', fontSize: 12, fontFamily: fontFamily.regular, lineHeight: 16 },
    inviteBlock: {
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.28)',
        backgroundColor: 'rgba(232,210,0,0.06)',
        paddingHorizontal: 14,
        paddingTop: 12,
        paddingBottom: 12,
    },
    inviteTitle: { color: GOLD, fontSize: 14, fontFamily: fontFamily.semiBold, fontWeight: '600', letterSpacing: 0.2 },
    inviteSub: { color: 'rgba(255,255,255,0.62)', fontSize: 12, fontFamily: fontFamily.regular, lineHeight: 17, marginTop: 3, marginBottom: 10 },
    codeInput: {
        height: 46,
        borderRadius: 12,
        backgroundColor: 'rgba(0,0,0,0.3)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.12)',
        paddingHorizontal: 14,
        color: '#F2F2F2',
        fontSize: 16,
        fontFamily: fontFamily.medium,
        letterSpacing: 3,
        textAlign: 'center',
    },
    pasteLink: { alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 8 },
    pasteLinkText: { color: GOLD, fontSize: 10, fontFamily: fontFamily.medium, letterSpacing: 2 },
});
