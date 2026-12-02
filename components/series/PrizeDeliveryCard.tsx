import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import type { TFunction } from 'i18next';
import { useRouter } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { trackTap } from '@/lib/analytics';
import { type MyPrize, useMyPrizes } from '@/lib/api/seriesPrizes';
import { getFormatLocale } from '@/lib/i18n';
import { OPEN_STATUSES } from '@/lib/seriesPrizeDelivery';
import { isUnannounced } from '@/lib/seriesInvite';
import { storageImage } from '@/lib/storageImage';
import { CARD_BG, CARD_BORDER, GOLD, GREEN, HAIR, SectionLabel, TEXT, TEXT_2, TEXT_3 } from './SeriesLane';
import { NAMED, PLACE_NAMES } from './SeriesPrizes';
import { useSeasonCard } from './season';
import { placeOrdinal } from './seriesView';

/** What the win was, as the winners list says it: CHAMPION, SQUAD BUILDER, EVERY MOVE COUNTS, BOUNTY … */
export function winTitle(p: Pick<MyPrize, 'prize_kind' | 'place'>, t: TFunction): string {
    if (p.prize_kind === 'place') return (PLACE_NAMES[p.place - 1] ?? placeOrdinal(p.place)).toUpperCase();
    if (p.prize_kind === 'draw') return 'EVERY MOVE COUNTS';
    if (p.prize_kind === 'city') return t('series:prizes.winners.topCity');
    if (p.prize_kind === 'bounty') return t('series:bounty.tag');
    return (NAMED[p.prize_kind as keyof typeof NAMED]?.title ?? p.prize_kind).toUpperCase();
}

/** The prize's own name, or "Your prize" while it's still a placeholder (TBC). */
export function prizeName(p: Pick<MyPrize, 'prize'>, t: TFunction): string {
    return isUnannounced(p.prize) ? t('series:delivery.screen.prizeFallback') : p.prize;
}

export function postedLine(p: Pick<MyPrize, 'carrier' | 'tracking' | 'posted_at'>, t: TFunction): string | null {
    if (p.carrier && p.tracking) return t('series:delivery.card.postedWith', { carrier: p.carrier, tracking: p.tracking });
    if (p.carrier) return t('series:delivery.card.postedCarrier', { carrier: p.carrier });
    if (p.posted_at) {
        const date = new Date(p.posted_at).toLocaleDateString(getFormatLocale(), { day: 'numeric', month: 'short' });
        return t('series:delivery.card.postedOn', { date });
    }
    return null;
}

/**
 * The prizes you won that go in the post, until they reach you: "add your
 * address", then "address in", then "on its way" with the tracking. Shows only
 * when there is one; tapping a row opens the address form.
 */
export function PrizeDeliveryCard({ bare = false }: {
    /** Just the rows, edge to edge in their parent: no label, no side margin (the Start Line). */
    bare?: boolean;
} = {}) {
    const { t } = useTranslation();
    const router = useRouter();
    const sc = useSeasonCard();
    const { data } = useMyPrizes();
    const open = (data?.prizes ?? []).filter((p) => OPEN_STATUSES.includes(p.status));
    if (!open.length) return null;
    return (
        <>
            {!bare && <SectionLabel text={open.length > 1 ? t('series:delivery.card.labelMany') : t('series:delivery.card.label')} />}
            <View style={[s.list, sc, bare && { marginHorizontal: 0 }]}>
                {open.map((p, i) => {
                    const owed = p.status === 'owed';
                    const status = owed ? t('series:delivery.card.owed')
                        : p.status === 'address_in' ? t('series:delivery.card.addressIn') : t('series:delivery.card.posted');
                    const line = owed ? t('series:delivery.card.owedLine')
                        : p.status === 'address_in' ? t('series:delivery.card.addressInLine', { postcode: p.address?.postcode ?? '' })
                            : postedLine(p, t);
                    const name = prizeName(p, t);
                    const img = p.image_url ? storageImage(p.image_url, 256, 256) ?? p.image_url : null;
                    return (
                        <Pressable
                            key={`${p.kind}-${p.id}`}
                            style={({ pressed }) => [s.row, i > 0 && s.rule, pressed && { opacity: 0.7 }]}
                            onPress={() => {
                                trackTap('series_prize_open', { status: p.status });
                                router.push({ pathname: '/series-prize', params: { kind: p.kind, id: p.id } });
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={t('series:delivery.card.a11y', { what: winTitle(p, t), prize: name, state: [status, line].filter(Boolean).join('. ') })}
                        >
                            {img
                                ? <Image source={{ uri: img }} style={s.thumb} contentFit="cover" />
                                : (
                                    <View style={[s.thumb, s.icon]}>
                                        <Ionicons name="gift-outline" size={20} color={GOLD} />
                                    </View>
                                )}
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={[s.status, { color: owed ? GOLD : p.status === 'posted' ? GREEN : TEXT_3 }]} numberOfLines={1}>{status}</Text>
                                <Text style={s.title} numberOfLines={1}>{name}</Text>
                                {line ? <Text style={s.sub} numberOfLines={1}>{line}</Text> : null}
                            </View>
                            {owed
                                ? <View style={s.pill}><Text style={s.pillText}>{t('series:delivery.card.add')}</Text></View>
                                : <Ionicons name="chevron-forward" size={16} color={TEXT_3} />}
                        </Pressable>
                    );
                })}
            </View>
        </>
    );
}

const s = StyleSheet.create({
    list: { marginHorizontal: 16, borderRadius: 18, backgroundColor: CARD_BG, borderWidth: 1, borderColor: CARD_BORDER, overflow: 'hidden' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 12 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: HAIR },
    thumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: '#0b0b0b' },
    icon: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(232,210,0,0.25)', backgroundColor: 'rgba(232,210,0,0.06)' },
    status: { marginBottom: 3, fontSize: 8, fontWeight: '700', letterSpacing: 1.3 },
    title: { fontSize: 15, fontWeight: '400', color: TEXT },
    sub: { marginTop: 2, fontSize: 12, fontWeight: '300', color: TEXT_2 },
    pill: { height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center' },
    pillText: { fontSize: 9, fontWeight: '800', letterSpacing: 1.4, color: '#080808' },
});
