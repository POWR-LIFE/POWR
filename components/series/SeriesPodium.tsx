import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient as SvgGradient, Stop } from 'react-native-svg';

import { TIER_STOPS } from '@/components/honours/HonourIcon';
import { Avatar } from '@/components/social/Avatar';
import { fontFamily } from '@/constants/tokens';
import { seriesNum } from '@/lib/api/series';
import { known } from '@/lib/dev/seriesPrototype';
import { BRONZE, GOLD, SeriesLane, SILVER, TEXT, TEXT_3 } from './SeriesLane';
import { PLACE_NAMES } from './SeriesPrizes';
import { useSeasonCard } from './season';
import type { SeriesView } from './seriesView';

type You = { name: string; initials: string; avatarUrl: string | null };

/** The podium's metals: the brand yellow for 1st, the trophies' silver and bronze. */
const RING: Record<1 | 2 | 3, [string, string, string, string]> = {
    1: ['#FFF4A3', GOLD, '#A89700', '#F1E356'],
    2: TIER_STOPS.silver,
    3: TIER_STOPS.bronze,
};
const MEDAL: Record<1 | 2 | 3, string> = { 1: GOLD, 2: SILVER, 3: BRONZE };
/** 2 · 1 · 3, as a podium stands. */
const ORDER: (1 | 2 | 3)[] = [2, 1, 3];
const RISER: Record<1 | 2 | 3, number> = { 1: 112, 2: 86, 3: 68 };

let ringSeq = 0;
function Ring({ size, place, children }: { size: number; place: 1 | 2 | 3; children: React.ReactNode }) {
    const id = useRef(`pod${++ringSeq}`).current;
    const [a, b, c, d] = RING[place];
    const stroke = 2.5;
    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
                <Defs>
                    <SvgGradient id={id} x1="0" y1="0" x2={String(size)} y2={String(size)} gradientUnits="userSpaceOnUse">
                        <Stop offset="0" stopColor={a} />
                        <Stop offset="0.38" stopColor={b} />
                        <Stop offset="0.7" stopColor={c} />
                        <Stop offset="1" stopColor={d} />
                    </SvgGradient>
                </Defs>
                <Circle cx={size / 2} cy={size / 2} r={size / 2 - stroke} stroke={`url(#${id})`} strokeWidth={stroke} fill="none" />
            </Svg>
            {children}
        </View>
    );
}

/**
 * The League once a round is over: the board becomes a podium (2 · 1 · 3),
 * 4th to 6th under it, then you, and the way to your final card. The final
 * board as the server left it at the gun (get_series_board, state 'ended');
 * the prizes are only confirmed once the results are announced, which the
 * winners list under it shows. Your place, the Draw and the next round sit
 * on the Series card pinned above, so they aren't said twice here.
 */
export function SeriesPodium({ v, you, avatarOf, onShare }: {
    v: SeriesView;
    you: You;
    /** A board member's photo (live rows carry one); null = their initials. */
    avatarOf: (id: string) => string | null;
    onShare: () => void;
}) {
    const { t } = useTranslation();
    const sc = useSeasonCard();
    const all = known(v.board).sort((a, b) => a.rank - b.rank);
    const top = ORDER.map((n) => all.find((k) => k.rank === n)).filter((k): k is NonNullable<typeof k> => !!k);
    // No podium to stand (a round that ended with fewer than three on the board): nothing here.
    if (top.length < 3) return null;
    const rest = all.filter((k) => k.rank >= 4 && k.rank <= 6);
    const me = all.find((k) => k.p.you) ?? null;
    const below = me && me.rank > 6 ? me : null;
    const gap = below ? below.rank - 7 : 0;
    const f = v.finish;
    const nameOf = (p: (typeof all)[number]['p']) => (p.you ? you.name : p.name);
    return (
        <View style={s.wrap}>
            <View style={s.head}>
                <Text style={s.h1}>
                    {t('series:podium.titleLight')} <Text style={s.h1Bold}>{t('series:podium.titleBold')}</Text>
                </Text>
                <Text style={s.headRight} numberOfLines={1}>{t('series:podium.raced', { span: v.round.span, n: seriesNum(v.hero.total) })}</Text>
            </View>

            <View style={s.podium}>
                {top.map(({ p, rank }) => {
                    const place = rank as 1 | 2 | 3;
                    const ring = place === 1 ? 72 : 58;
                    const name = nameOf(p);
                    return (
                        <View
                            key={p.id}
                            style={s.col}
                            accessible
                            accessibilityLabel={t('series:podium.a11y', { place: PLACE_NAMES[place - 1], name, points: seriesNum(p.pts) })}
                        >
                            <Ring size={ring} place={place}>
                                <Avatar
                                    friend={{ id: p.id, username: '', displayName: name, status: 'accepted', avatarUrl: p.you ? you.avatarUrl : avatarOf(p.id) }}
                                    size={ring - 10}
                                />
                            </Ring>
                            <Text style={[s.name, p.you && { color: GOLD }]} numberOfLines={1}>{name}</Text>
                            <Text style={s.pts}><Text style={[s.ptsNum, { color: MEDAL[place] }]}>{seriesNum(p.pts)}</Text> pts</Text>
                            <View style={[s.riser, { height: RISER[place], borderTopColor: MEDAL[place] }, sc && { backgroundColor: sc.backgroundColor }]}>
                                <Text style={[s.riserNum, { color: MEDAL[place], fontSize: place === 1 ? 40 : 32, lineHeight: place === 1 ? 44 : 36 }]}>{place}</Text>
                                <Text style={[s.riserName, { color: MEDAL[place] }]} numberOfLines={1}>{PLACE_NAMES[place - 1].toUpperCase()}</Text>
                            </View>
                        </View>
                    );
                })}
            </View>

            {rest.length > 0 && (
                <View style={s.rows}>
                    {rest.map(({ p, rank }, i) => (
                        <SeriesLane key={p.id} p={p} rank={rank} title={null} isMe={p.you} dark={false} first={i === 0} you={you} still />
                    ))}
                </View>
            )}
            {gap > 0 && <Text style={s.more}>{t('series:podium.more', { n: seriesNum(gap) }).toUpperCase()}</Text>}
            {below && (
                <View style={s.rows}>
                    <SeriesLane p={below.p} rank={below.rank} title={null} isMe dark={false} first you={you} still />
                </View>
            )}

            {(me || f) && (
                <Pressable
                    onPress={() => { void Haptics.selectionAsync(); onShare(); }}
                    style={({ pressed }) => [s.share, pressed && { opacity: 0.85 }]}
                    accessibilityRole="button"
                >
                    <Ionicons name="share-outline" size={16} color="#0a0a0a" />
                    <Text style={s.shareText}>{t('series:podium.share').toUpperCase()}</Text>
                </Pressable>
            )}
        </View>
    );
}

const s = StyleSheet.create({
    wrap: { paddingHorizontal: 16, gap: 0 },
    head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
    h1: { fontFamily: fontFamily.extraLight, fontSize: 26, lineHeight: 30, letterSpacing: -0.4, color: TEXT },
    h1Bold: { fontFamily: fontFamily.semiBold, color: GOLD },
    headRight: { flexShrink: 1, fontFamily: fontFamily.light, fontSize: 12, color: TEXT_3 },
    podium: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 14 },
    col: { flex: 1, alignItems: 'center', minWidth: 0 },
    name: { marginTop: 8, maxWidth: '100%', fontFamily: fontFamily.regular, fontSize: 13, color: TEXT },
    pts: { marginTop: 2, fontFamily: fontFamily.light, fontSize: 12, color: TEXT_3 },
    ptsNum: { fontFamily: fontFamily.medium },
    riser: {
        marginTop: 8, alignSelf: 'stretch', borderTopLeftRadius: 12, borderTopRightRadius: 12, borderTopWidth: 2,
        backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center', paddingTop: 10,
    },
    riserNum: { fontFamily: fontFamily.extraLight },
    riserName: { marginTop: 6, fontFamily: fontFamily.medium, fontSize: 9, letterSpacing: 1.6 },
    rows: { marginHorizontal: -16 },
    more: { textAlign: 'center', paddingVertical: 7, fontFamily: fontFamily.regular, fontSize: 11, letterSpacing: 1.6, color: TEXT_3 },
    share: { marginTop: 16, height: 46, borderRadius: 23, backgroundColor: GOLD, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    shareText: { fontFamily: fontFamily.bold, fontSize: 12, letterSpacing: 1.5, color: '#0a0a0a' },
});
