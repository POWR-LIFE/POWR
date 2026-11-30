import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
    type TextInputProps, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { postedLine, prizeName, winTitle } from '@/components/series/PrizeDeliveryCard';
import { useKeyboardHeight } from '@/hooks/useKeyboardHeight';
import { trackTap } from '@/lib/analytics';
import { type MyPrize, saveMyPrizeAddress, useMyPrizes } from '@/lib/api/seriesPrizes';
import { getFormatLocale } from '@/lib/i18n';
import {
    addressError, BLANK_ADDRESS, type DeliveryAddress, type DeliveryError, errorField, pickPrize, ukPostcode,
} from '@/lib/seriesPrizeDelivery';
import { storageImage } from '@/lib/storageImage';

const GOLD = '#E8D200';
const GREEN = '#4ade80';
const RED = '#f87171';
const TEXT = '#F2F2F2';
const DIM = 'rgba(255,255,255,0.55)';
const MUTED = 'rgba(255,255,255,0.3)';
const BORDER = 'rgba(255,255,255,0.08)';

const keyOf = (p: Pick<MyPrize, 'kind' | 'id'>) => `${p.kind}:${p.id}`;
const fromSaved = (a: MyPrize['address']): DeliveryAddress => (a
    ? { name: a.name ?? '', line1: a.line1 ?? '', line2: a.line2 ?? '', city: a.city ?? '', postcode: a.postcode ?? '', phone: a.phone ?? '' }
    : BLANK_ADDRESS);

/**
 * Where to post a Series prize you won (20261130170000). The push and the
 * League card open it on one win (?kind=&id=); without them it opens on the
 * first still waiting for an address. UK only. Until the prize is in the post
 * the address can change; after that this screen says where it went.
 */
export default function SeriesPrizeScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation();
    const params = useLocalSearchParams<{ kind?: string; id?: string }>();
    const { data, loaded, refresh } = useMyPrizes(true);
    const prizes = data?.prizes ?? [];
    const [picked, setPicked] = useState<{ kind: string; id: string } | null>(null);
    const prize = pickPrize(prizes, picked?.kind ?? params.kind, picked?.id ?? params.id);
    const key = prize ? keyOf(prize) : null;

    const [addr, setAddr] = useState<DeliveryAddress>(BLANK_ADDRESS);
    const [seeded, setSeeded] = useState<string | null>(null);
    const [error, setError] = useState<DeliveryError | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState<string | null>(null);

    // Fill the form once per win: its own address, else the last one you gave us.
    useEffect(() => {
        if (!prize || !key || seeded === key) return;
        setAddr(fromSaved(prize.address ?? data?.last_address ?? null));
        setError(null);
        setSeeded(key);
    }, [prize, key, seeded, data?.last_address]);

    const kb = useKeyboardHeight();
    const scroll = useRef<ScrollView>(null);
    const ys = useRef<Partial<Record<keyof DeliveryAddress, number>>>({});
    const refs = useRef<Partial<Record<keyof DeliveryAddress, TextInput | null>>>({});
    const reveal = (f: keyof DeliveryAddress) => {
        const y = ys.current[f];
        if (y == null) return;
        setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, y - 90), animated: true }), 160);
    };

    const close = () => {
        if (router.canGoBack()) router.back();
        else router.replace({ pathname: '/(tabs)/league', params: { focus: 'series' } });
    };

    const save = async () => {
        if (!prize) return;
        const bad = addressError(addr);
        if (bad) {
            setError(bad);
            const f = errorField(bad);
            if (f) { refs.current[f]?.focus(); reveal(f); }
            return;
        }
        setSaving(true);
        setError(null);
        const r = await saveMyPrizeAddress(prize, addr);
        setSaving(false);
        if (!r.ok) {
            setError(r.error);
            trackTap('series_prize_address_error', { error: r.error });
            return;
        }
        trackTap('series_prize_address_saved', { kind: prize.prize_kind, change: prize.status !== 'owed' });
        setSaved(keyOf(prize));
        refresh();
    };

    const set = (f: keyof DeliveryAddress) => (v: string) => {
        setAddr((a) => ({ ...a, [f]: v }));
        if (error && errorField(error) === f) setError(null);
    };
    const field = (f: keyof DeliveryAddress, label: string, props: TextInputProps, next?: keyof DeliveryAddress) => (
        <View key={f} onLayout={(e) => { ys.current[f] = e.nativeEvent.layout.y; }}>
            <Text style={s.label}>{label.toUpperCase()}</Text>
            <TextInput
                ref={(r) => { refs.current[f] = r; }}
                accessibilityLabel={label}
                value={addr[f]}
                onChangeText={set(f)}
                onFocus={() => reveal(f)}
                onBlur={f === 'postcode' ? () => { const pc = ukPostcode(addr.postcode); if (pc) setAddr((a) => ({ ...a, postcode: pc })); } : undefined}
                style={[s.input, errorField(error) === f && s.inputBad]}
                placeholderTextColor={MUTED}
                returnKeyType={next ? 'next' : 'done'}
                onSubmitEditing={next ? () => refs.current[next]?.focus() : () => { void save(); }}
                blurOnSubmit={!next}
                {...props}
            />
            {error && errorField(error) === f
                ? <Text style={s.fieldErr} accessibilityLiveRegion="polite">{t(`series:delivery.errors.${error}`)}</Text>
                : null}
        </View>
    );

    const lift = Platform.OS === 'android' ? kb : 0;
    const done = !!prize && saved === key;
    const locked = prize && (prize.status === 'posted' || prize.status === 'delivered' || prize.status === 'not_needed');
    const img = prize?.image_url ? storageImage(prize.image_url, 960, 600) ?? prize.image_url : null;
    const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(getFormatLocale(), { day: 'numeric', month: 'long' }) : '');

    return (
        <View style={[s.screen, { paddingTop: insets.top }]}>
            <View style={s.header}>
                <Pressable style={s.backBtn} onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common:actions.back')}>
                    <Ionicons name="chevron-back" size={22} color={DIM} />
                </Pressable>
                <Text style={s.headerTitle}>{t('series:delivery.screen.title')}</Text>
                <View style={s.backBtn} />
            </View>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
                <ScrollView
                    ref={scroll}
                    contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 40 + lift }]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {!loaded ? (
                        <ActivityIndicator color={GOLD} style={{ marginTop: 80 }} />
                    ) : !data ? (
                        <View style={s.center}>
                            <Text style={s.lede}>{t('series:delivery.screen.loadError')}</Text>
                            <Pressable onPress={refresh} style={s.ghostBtn} accessibilityRole="button">
                                <Text style={s.ghostBtnText}>{t('series:delivery.screen.retry')}</Text>
                            </Pressable>
                        </View>
                    ) : !prize ? (
                        <View style={s.center}>
                            <Ionicons name="gift-outline" size={28} color={MUTED} />
                            <Text style={s.blockTitle}>{t('series:delivery.screen.emptyTitle')}</Text>
                            <Text style={s.lede}>{t('series:delivery.screen.emptyBody')}</Text>
                        </View>
                    ) : (
                        <>
                            {prizes.length > 1 && (
                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
                                    {prizes.map((p) => {
                                        const on = keyOf(p) === key;
                                        return (
                                            <Pressable
                                                key={keyOf(p)}
                                                onPress={() => { setPicked({ kind: p.kind, id: p.id }); setSaved(null); }}
                                                style={[s.chip, on && s.chipOn]}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected: on }}
                                            >
                                                <Text style={[s.chipText, on && s.chipTextOn]} numberOfLines={1}>{prizeName(p, t)}</Text>
                                            </Pressable>
                                        );
                                    })}
                                </ScrollView>
                            )}

                            <View style={s.hero}>
                                {img ? <Image source={{ uri: img }} style={s.heroImg} contentFit="cover" /> : null}
                                <View style={s.heroText}>
                                    <Text style={s.eyebrow} numberOfLines={1}>{`${winTitle(prize, t)} · ${prize.round.name.toUpperCase()}`}</Text>
                                    <Text style={s.prizeName}>{prizeName(prize, t)}</Text>
                                    {prize.sponsor ? <Text style={s.sponsor}>{prize.sponsor}</Text> : null}
                                </View>
                            </View>

                            {done ? (
                                <View style={s.block}>
                                    <Ionicons name="checkmark-circle" size={28} color={GREEN} />
                                    <Text style={s.blockTitle}>{t('series:delivery.screen.savedTitle')}</Text>
                                    <Text style={s.lede}>{t('series:delivery.screen.savedBody')}</Text>
                                    <AddressLines a={prize.address ?? { ...addr, line2: addr.line2 || null, phone: addr.phone || null, postcode: ukPostcode(addr.postcode) ?? addr.postcode }} label={t('series:delivery.screen.sendingTo')} />
                                    <Pressable onPress={close} style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]} accessibilityRole="button">
                                        <Text style={s.ctaText}>{t('series:delivery.screen.done')}</Text>
                                    </Pressable>
                                </View>
                            ) : locked ? (
                                <View style={s.block}>
                                    <Ionicons
                                        name={prize.status === 'not_needed' ? 'information-circle-outline' : prize.status === 'delivered' ? 'checkmark-circle' : 'cube-outline'}
                                        size={28}
                                        color={prize.status === 'not_needed' ? DIM : GREEN}
                                    />
                                    <Text style={s.blockTitle}>{t(prize.status === 'not_needed' ? 'series:delivery.screen.notNeededTitle'
                                        : prize.status === 'delivered' ? 'series:delivery.screen.deliveredTitle' : 'series:delivery.screen.postedTitle')}</Text>
                                    {prize.status === 'not_needed'
                                        ? <Text style={s.lede}>{t('series:delivery.screen.notNeededBody')}</Text>
                                        : prize.status === 'delivered'
                                            ? <Text style={s.lede}>{t('series:delivery.screen.deliveredBody')}</Text>
                                            : (
                                                <>
                                                    {prize.posted_at ? <Text style={s.lede}>{t('series:delivery.screen.postedOn', { date: date(prize.posted_at) })}</Text> : null}
                                                    {prize.carrier ? <Text style={s.tracking} selectable>{postedLine(prize, t)}</Text> : null}
                                                </>
                                            )}
                                    {prize.status !== 'not_needed' && prize.address ? <AddressLines a={prize.address} label={t('series:delivery.screen.sendingTo')} /> : null}
                                    {prize.status === 'posted' ? <Text style={s.hint}>{t('series:delivery.screen.wrongAddress')}</Text> : null}
                                </View>
                            ) : (
                                <>
                                    <Text style={s.lede}>{prize.status === 'owed' ? t('series:delivery.screen.lede') : t('series:delivery.screen.ledeChange')}</Text>
                                    {field('name', t('series:delivery.screen.name'), { autoComplete: 'name', textContentType: 'name', autoCapitalize: 'words', maxLength: 100 }, 'line1')}
                                    {field('line1', t('series:delivery.screen.line1'), { autoComplete: 'address-line1', textContentType: 'streetAddressLine1', autoCapitalize: 'words', maxLength: 100 }, 'line2')}
                                    {field('line2', t('series:delivery.screen.line2'), { autoComplete: 'address-line2', textContentType: 'streetAddressLine2', autoCapitalize: 'words', maxLength: 100 }, 'city')}
                                    {field('city', t('series:delivery.screen.city'), { autoComplete: 'postal-address-locality', textContentType: 'addressCity', autoCapitalize: 'words', maxLength: 60 }, 'postcode')}
                                    {field('postcode', t('series:delivery.screen.postcode'), { autoComplete: 'postal-code', textContentType: 'postalCode', autoCapitalize: 'characters', autoCorrect: false, maxLength: 10 }, 'phone')}
                                    <Text style={s.label}>{t('series:delivery.screen.country').toUpperCase()}</Text>
                                    <View style={[s.input, s.inputFixed]}>
                                        <Text style={s.fixedText}>{t('series:delivery.screen.uk')}</Text>
                                        <Ionicons name="lock-closed-outline" size={14} color={MUTED} />
                                    </View>
                                    <Text style={[s.hint, { marginTop: -6, marginBottom: 16 }]}>{t('series:delivery.screen.ukOnly')}</Text>
                                    {field('phone', t('series:delivery.screen.phone'), { autoComplete: 'tel', textContentType: 'telephoneNumber', keyboardType: 'phone-pad', maxLength: 24 })}
                                    <Text style={[s.hint, { marginTop: -6, marginBottom: 20 }]}>{t('series:delivery.screen.phoneHint')}</Text>

                                    {/* Field errors sit under their field; this one is for the rest (already posted, offline …). */}
                                    {error && !errorField(error) ? <Text style={s.err} accessibilityLiveRegion="polite">{t(`series:delivery.errors.${error}`)}</Text> : null}
                                    <Pressable
                                        onPress={() => { void save(); }}
                                        disabled={saving}
                                        style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]}
                                        accessibilityRole="button"
                                    >
                                        {saving ? <ActivityIndicator color="#080808" />
                                            : <Text style={s.ctaText}>{prize.status === 'owed' ? t('series:delivery.screen.save') : t('series:delivery.screen.update')}</Text>}
                                    </Pressable>
                                    <Text style={[s.hint, { textAlign: 'center', marginTop: 14 }]}>{t('series:delivery.screen.privacy')}</Text>
                                </>
                            )}
                        </>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
        </View>
    );
}

function AddressLines({ a, label }: { a: NonNullable<MyPrize['address']>; label: string }) {
    const { t } = useTranslation();
    const lines = [a.name, a.line1, a.line2, a.city, a.postcode, t('series:delivery.screen.uk')].filter(Boolean);
    return (
        <View style={s.addr}>
            <Text style={s.label}>{label}</Text>
            {lines.map((l, i) => <Text key={i} style={s.addrLine} selectable>{l}</Text>)}
        </View>
    );
}

const s = StyleSheet.create({
    screen: { flex: 1, backgroundColor: '#0d0d0d' },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 },
    backBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '400', letterSpacing: 0.5, color: TEXT },
    content: { paddingHorizontal: 20, paddingTop: 8 },
    center: { alignItems: 'center', gap: 10, marginTop: 70, paddingHorizontal: 12 },
    chips: { gap: 8, paddingBottom: 14 },
    chip: { height: 32, maxWidth: 220, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1, borderColor: BORDER, justifyContent: 'center' },
    chipOn: { borderColor: 'rgba(232,210,0,0.5)', backgroundColor: 'rgba(232,210,0,0.08)' },
    chipText: { fontSize: 12, color: DIM },
    chipTextOn: { color: GOLD },
    hero: { borderRadius: 18, overflow: 'hidden', backgroundColor: '#141414', borderWidth: 1, borderColor: 'rgba(232,210,0,0.22)', marginBottom: 20 },
    heroImg: { width: '100%', aspectRatio: 16 / 10, maxHeight: 210, backgroundColor: '#0b0b0b' },
    heroText: { padding: 16, gap: 4 },
    eyebrow: { fontSize: 9, fontWeight: '800', letterSpacing: 1.8, color: GOLD },
    prizeName: { fontSize: 20, fontWeight: '500', color: TEXT },
    sponsor: { fontSize: 13, fontWeight: '300', color: DIM },
    lede: { fontSize: 14, fontWeight: '300', lineHeight: 20, color: DIM, marginBottom: 18, textAlign: 'left' },
    block: { alignItems: 'flex-start', gap: 6 },
    blockTitle: { fontSize: 18, fontWeight: '500', color: TEXT, marginTop: 4 },
    tracking: { fontSize: 14, color: TEXT, marginBottom: 12 },
    addr: { alignSelf: 'stretch', borderRadius: 14, borderWidth: 1, borderColor: BORDER, backgroundColor: 'rgba(255,255,255,0.03)', padding: 14, marginBottom: 16 },
    addrLine: { fontSize: 14, color: TEXT, lineHeight: 20 },
    label: { fontSize: 9, fontWeight: '800', letterSpacing: 2.5, color: MUTED, marginBottom: 8, marginTop: 6 },
    input: { height: 48, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: BORDER, paddingHorizontal: 14, color: TEXT, fontSize: 15, marginBottom: 14 },
    inputBad: { borderColor: 'rgba(248,113,113,0.7)', marginBottom: 6 },
    fieldErr: { fontSize: 12, color: RED, marginBottom: 14 },
    inputFixed: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    fixedText: { fontSize: 15, color: DIM },
    hint: { fontSize: 12, fontWeight: '300', color: MUTED, lineHeight: 17 },
    err: { fontSize: 12, color: RED, textAlign: 'center', marginBottom: 10 },
    cta: { alignSelf: 'stretch', height: 50, borderRadius: 25, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center' },
    ctaText: { fontSize: 11, fontWeight: '800', letterSpacing: 2, color: '#080808' },
    ghostBtn: { height: 40, paddingHorizontal: 18, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(232,210,0,0.35)', justifyContent: 'center' },
    ghostBtnText: { fontSize: 10, fontWeight: '800', letterSpacing: 2, color: GOLD },
});
