import { LinearGradient } from 'expo-linear-gradient';
import { forwardRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View, type ViewProps } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { ActivityIcon } from '@/components/ActivityIcon';
import { HonourIcon } from '@/components/honours/HonourIcon';
import { type SeasonDef, SeriesLockup, mixHex, seasonCard } from '@/components/series/season';
import { NAMED, PLACE_NAMES } from '@/components/series/SeriesPrizes';
import { ACTIVITIES, type ActivityType } from '@/constants/activities';
import { type Honour, honourName } from '@/constants/honours';
import { fontFamily } from '@/constants/tokens';
import { seriesNum, seriesOrdinal } from '@/lib/api/series';
import { getFormatLocale } from '@/lib/i18n';
import {
    compactSteps, type FinalKind, type FinalStat, type FinalTile, type FinalWin, formatDuration,
} from '@/lib/seriesFinalCard';
import { isUnannounced } from '@/lib/seriesInvite';
import { cabinet } from '@/lib/seriesShareCard';

/** Height ÷ width: the card is 9:16, 1080×1920 when posted or saved (Stories). */
export const FINAL_CARD_RATIO = 16 / 9;

// The Series' own colours, as on the standing card (SeriesStandingCard).
const TEXT = '#F2F2F2';
const DIM = 'rgba(242,242,242,0.55)';
const LABEL = 'rgba(242,242,242,0.62)';
const GHOST = 'rgba(255,255,255,0.2)';
const GHOST_TEXT = 'rgba(255,255,255,0.28)';
const RULE = 'rgba(255,255,255,0.14)';
const TILE = 'rgba(255,255,255,0.04)';
const GOLD = '#E8D200';

const TILE_ACTIVITY: Record<FinalTile['key'], ActivityType> = { gym: 'gym', run: 'running', walk: 'walking', ride: 'cycling', other: 'hiit' };

interface SeriesFinalCardProps extends ViewProps {
    def: SeasonDef;
    kind: FinalKind;
    /** Your announced result (king / prize cards); null on the position card. */
    win: FinalWin | null;
    roundName: string;
    name: string;
    rank: number;
    total: number;
    points: number;
    tiles: FinalTile[];
    stats: FinalStat[];
    honours: Honour[];
    /** The round after this one, for the King's sign-off; null when the season's over. */
    next: { name: string; date: string } | null;
    /** Width in dp the card renders at. Height is derived 9:16. */
    width: number;
    onReady?: () => void;
}

/**
 * The Series card once a round is over, in three versions (Elliot's design,
 * 30 Nov 2026): the King (the round's announced 1st), a prize winner, and
 * everyone else's final position. Activity tiles, the round in numbers and
 * the trophy cabinet underneath. Drawn on a 1080-wide grid and scaled,
 * captured with react-native-view-shot like every other card. Every number
 * is the server's (lib/seriesFinalCard.ts picks which ones, never a 0).
 */
export const SeriesFinalCard = forwardRef<View, SeriesFinalCardProps>(
    ({ def, kind, win, roundName, name, rank, total, points, tiles, stats, honours, next, width, onReady, style, ...rest }, ref) => {
        const { t } = useTranslation();
        const height = width * FINAL_CARD_RATIO;
        const s = width / 1080;
        // Vector only (P, icons): ready as soon as it's mounted.
        useEffect(() => { onReady?.(); }, [onReady]);

        const box = cabinet(honours);
        const label = { fontSize: 23 * s, lineHeight: 28 * s, letterSpacing: 9 * s };
        const small = { fontSize: 22 * s, lineHeight: 28 * s, letterSpacing: 1.5 * s };
        // A prize still called "TBC" in /admin/series says nothing on a card.
        const prizeText = win?.prize && !isUnannounced(win.prize)
            ?(win.sponsor ? t('series:finalCard.prizeFrom', { prize: win.prize, sponsor: win.sponsor }) : t('series:finalCard.prize', { prize: win.prize }))
            : null;

        const header = (
            <View style={styles.between}>
                <SeriesLockup height={64 * s} def={def} words={false} color={TEXT} />
                <View style={{ alignItems: 'flex-end' }}>
                    <Text allowFontScaling={false} style={[styles.season, { fontSize: 24 * s, lineHeight: 30 * s, letterSpacing: 11 * s }]}>{def.name.toUpperCase()}</Text>
                    <Text allowFontScaling={false} style={[styles.dim, { fontSize: 23 * s, lineHeight: 30 * s, letterSpacing: 9 * s, marginTop: 12 * s }]}>
                        {t('series:shareCard.final', { round: roundName }).toUpperCase()}
                    </Text>
                </View>
            </View>
        );

        const statRow = stats.length > 0 && (
            <View style={[styles.row, { alignItems: 'flex-start' }, kind === 'king' && { justifyContent: 'center' }]}>
                {stats.map((st) => (
                    <View key={st.key} style={{ flex: 1, alignItems: kind === 'king' ? 'center' : 'flex-start' }}>
                        <View style={[styles.row, { alignItems: 'baseline', height: 60 * s }]}>
                            <Text allowFontScaling={false} numberOfLines={1} style={[styles.light, { fontSize: 54 * s, lineHeight: 60 * s }]}>{statValue(st, t)}</Text>
                            {st.of != null && (
                                <Text allowFontScaling={false} style={[styles.light, { fontSize: 30 * s, lineHeight: 60 * s, color: DIM }]}>{`/${seriesNum(st.of)}`}</Text>
                            )}
                        </View>
                        <Text allowFontScaling={false} numberOfLines={1} style={[styles.label, small, { marginTop: 8 * s }]}>{statLabel(st, total, t)}</Text>
                    </View>
                ))}
            </View>
        );

        const tileGrid = tiles.length > 0 && (
            <>
                <Text allowFontScaling={false} style={[styles.labelStrong, label, { marginTop: 80 * s }]}>{t('series:finalCard.activity').toUpperCase()}</Text>
                <View style={[styles.row, { flexWrap: 'wrap', gap: 22 * s, marginTop: 28 * s }]}>
                    {tiles.map((tl) => (
                        <View
                            key={tl.key}
                            style={{
                                width: (912 * s - 22 * s) / 2, height: 180 * s, borderRadius: 24 * s, backgroundColor: TILE,
                                borderWidth: Math.max(1, 2 * s), borderColor: RULE, paddingHorizontal: 28 * s, paddingTop: 26 * s, paddingBottom: 24 * s,
                            }}
                        >
                            <View style={[styles.between, { alignItems: 'center' }]}>
                                <Text allowFontScaling={false} style={[styles.light, { fontSize: 26 * s, lineHeight: 32 * s, color: 'rgba(242,242,242,0.75)' }]}>{t(`series:finalCard.tile.${tl.key}`)}</Text>
                                <ActivityIcon activity={ACTIVITIES[TILE_ACTIVITY[tl.key]]} size={34 * s} color="rgba(242,242,242,0.7)" active={false} />
                            </View>
                            <View style={{ flex: 1 }} />
                            <View style={[styles.between, { alignItems: 'baseline' }]}>
                                <View style={[styles.row, { alignItems: 'baseline', gap: 12 * s }]}>
                                    <Text allowFontScaling={false} style={[styles.regular, { fontSize: 64 * s, lineHeight: 68 * s }]}>{seriesNum(tl.n)}</Text>
                                    <Text allowFontScaling={false} style={[styles.light, { fontSize: 24 * s, lineHeight: 30 * s, color: DIM }]}>{t(`series:finalCard.unit.${tl.key}`, { count: tl.n })}</Text>
                                </View>
                                {tl.extra && (
                                    <Text allowFontScaling={false} numberOfLines={1} style={[styles.medium, { fontSize: 26 * s, lineHeight: 32 * s }]}>{tileExtra(tl.extra, t)}</Text>
                                )}
                            </View>
                        </View>
                    ))}
                </View>
            </>
        );

        const trophies = (
            <>
                <Text allowFontScaling={false} style={[styles.labelStrong, label]}>
                    {t('series:finalCard.trophies', { earned: seriesNum(box.earned), total: seriesNum(box.total) }).toUpperCase()}
                </Text>
                <View style={[styles.row, { marginTop: 30 * s, alignItems: 'flex-start' }]}>
                    {box.columns.map((col) => (
                        <View key={col.kind} style={{ flex: 1, alignItems: 'center' }}>
                            {col.slots.map((slot, i) => (
                                <View key={i} style={{ height: 66 * s, alignItems: 'center', justifyContent: 'center' }}>
                                    {slot && <HonourIcon kind={col.kind} tier={slot.tier} size={46 * s} color={slot.earned ? undefined : GHOST} />}
                                </View>
                            ))}
                            <Text
                                allowFontScaling={false}
                                numberOfLines={1}
                                style={[styles.regular, { fontSize: 20 * s, lineHeight: 26 * s, marginTop: 12 * s, color: col.any ? GOLD : GHOST_TEXT }]}
                            >
                                {honourName(col.kind)}
                            </Text>
                        </View>
                    ))}
                </View>
            </>
        );

        const footer = (
            <View style={[styles.between, { alignItems: 'baseline' }]}>
                <Text allowFontScaling={false} style={[styles.light, { fontSize: 44 * s, lineHeight: 56 * s }]}>{t('series:shareCard.everyMove')}</Text>
                <Text allowFontScaling={false} style={[styles.label, { fontSize: 24 * s, lineHeight: 30 * s, letterSpacing: 2 * s }]}>powr.life</Text>
            </View>
        );

        let body: React.ReactNode;
        if (kind === 'king') {
            body = (
                <>
                    <View style={{ alignItems: 'center', marginTop: 96 * s }}>
                        <HonourIcon kind="king" tier="gold" size={200 * s} />
                        <Text allowFontScaling={false} style={[styles.medium, { color: GOLD, fontSize: 26 * s, lineHeight: 32 * s, letterSpacing: 12 * s, marginTop: 36 * s }]}>
                            {t('series:finalCard.crowned').toUpperCase()}
                        </Text>
                        <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.light, { fontSize: 120 * s, lineHeight: 128 * s, letterSpacing: -2 * s, marginTop: 28 * s, textAlign: 'center' }]}>
                            {name}
                        </Text>
                        <Text allowFontScaling={false} style={[styles.dim, { fontSize: 30 * s, lineHeight: 38 * s, marginTop: 18 * s, textAlign: 'center' }]}>
                            {[t('series:finalCard.kingLine', { total: seriesNum(total), points: seriesNum(points) }), prizeText].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                    <View style={{ marginTop: 64 * s }}>{statRow}</View>
                    <View style={{ marginTop: 68 * s }}>{trophies}</View>
                    {next && (
                        <>
                            <View style={[styles.rule, { marginTop: 52 * s }]} />
                            <Text allowFontScaling={false} style={[styles.labelStrong, label, { marginTop: 56 * s, textAlign: 'center' }]}>
                                {t('series:finalCard.next', { round: next.name, date: next.date }).toUpperCase()}
                            </Text>
                            <Text allowFontScaling={false} style={[styles.light, { fontSize: 68 * s, lineHeight: 78 * s, marginTop: 24 * s, textAlign: 'center' }]}>
                                {t('series:finalCard.pack')}
                            </Text>
                        </>
                    )}
                </>
            );
        } else if (kind === 'prize' && win) {
            const [title, line] = prizeTitle(win, t);
            body = (
                <>
                    <Text allowFontScaling={false} style={[styles.labelStrong, label, { color: GOLD, marginTop: 92 * s }]}>{t('series:finalCard.winner').toUpperCase()}</Text>
                    <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.light, { fontSize: 156 * s, lineHeight: 164 * s, letterSpacing: -4 * s, marginTop: 8 * s }]}>{title}</Text>
                    <View style={[styles.between, { alignItems: 'baseline', marginTop: 24 * s, gap: 24 * s }]}>
                        <Text allowFontScaling={false} numberOfLines={1} style={[styles.dim, { fontSize: 30 * s, lineHeight: 38 * s, flexShrink: 1 }]}>{line}</Text>
                        <Text allowFontScaling={false} style={[styles.regular, { color: GOLD, fontSize: 30 * s, lineHeight: 38 * s }]}>
                            {t('series:finalCard.rankPts', { rank: seriesNum(rank), points: seriesNum(points) })}
                        </Text>
                    </View>
                    {prizeText && <Text allowFontScaling={false} numberOfLines={2} style={[styles.regular, { fontSize: 30 * s, lineHeight: 38 * s, marginTop: 16 * s }]}>{prizeText}</Text>}
                    {tileGrid}
                    <View style={{ marginTop: 60 * s }}>{statRow}</View>
                    <View style={{ marginTop: 72 * s }}>{trophies}</View>
                </>
            );
        } else {
            body = (
                <>
                    <Text allowFontScaling={false} style={[styles.labelStrong, label, { marginTop: 100 * s }]}>{t('series:finalCard.finalPosition').toUpperCase()}</Text>
                    <View style={[styles.between, { alignItems: 'flex-end', marginTop: 8 * s }]}>
                        <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.light, { color: GOLD, fontSize: 248 * s, lineHeight: 252 * s, letterSpacing: -6 * s, flexShrink: 1 }]}>
                            {`#${seriesNum(rank)}`}
                        </Text>
                        <View style={{ alignItems: 'flex-end', marginBottom: 28 * s, marginLeft: 24 * s }}>
                            <Text allowFontScaling={false} style={[styles.light, { fontSize: 112 * s, lineHeight: 116 * s, letterSpacing: -2 * s }]}>{seriesNum(points)}</Text>
                            <Text allowFontScaling={false} style={[styles.labelStrong, { fontSize: 22 * s, lineHeight: 28 * s, letterSpacing: 8 * s, marginTop: 8 * s }]}>
                                {t('series:finalCard.points').toUpperCase()}
                            </Text>
                        </View>
                    </View>
                    {tileGrid}
                    <View style={{ marginTop: 60 * s }}>{statRow}</View>
                    <View style={[styles.rule, { marginTop: 56 * s }]} />
                    <View style={{ marginTop: 60 * s }}>{trophies}</View>
                </>
            );
        }

        // The season's own fade and light (Winter's); Autumn keeps the card's first look.
        const c = seasonCard(def);
        return (
            <View ref={ref} collapsable={false} style={[styles.root, { width, height, backgroundColor: def.ground }, style]} {...rest}>
                <LinearGradient
                    colors={c.fade ?? [mixHex(def.ground, '#1B2B28', 0.45), mixHex(def.ground, '#000000', 0.55), mixHex(def.ground, '#000000', 0.74)]}
                    locations={[0, 0.55, 1]}
                    style={StyleSheet.absoluteFillObject}
                />
                {/* The standing card's soft light; over the crown on the King's. */}
                <Svg width={width} height={height} style={StyleSheet.absoluteFillObject}>
                    <Defs>
                        <RadialGradient
                            id="finalGlow"
                            cx={kind === 'king' ? '50%' : '62%'}
                            cy={kind === 'king' ? '15%' : '6%'}
                            rx="70%"
                            ry={kind === 'king' ? '36%' : '46%'}
                            fx={kind === 'king' ? '50%' : '62%'}
                            fy={kind === 'king' ? '15%' : '6%'}
                        >
                            <Stop offset="0" stopColor={c.glow} stopOpacity={(kind === 'king' ? 0.2 : 0.16) * c.glowStrength} />
                            <Stop offset="1" stopColor={c.glow} stopOpacity="0" />
                        </RadialGradient>
                    </Defs>
                    <Rect x="0" y="0" width={width} height={height} fill="url(#finalGlow)" />
                </Svg>
                <View style={{ flex: 1, paddingHorizontal: 84 * s, paddingTop: 100 * s, paddingBottom: 72 * s }}>
                    {header}
                    {body}
                    <View style={{ flex: 1 }} />
                    {footer}
                </View>
            </View>
        );
    },
);
SeriesFinalCard.displayName = 'SeriesFinalCard';

type T = (k: string, o?: Record<string, unknown>) => string;

/** The prize card's title and the line under it: what it is, and what won it. */
function prizeTitle(w: FinalWin, t: T): [string, string] {
    if (w.kind === 'place') return [PLACE_NAMES[w.place - 1] ?? seriesOrdinal(w.place), t('series:finalCard.placeLine', { ord: seriesOrdinal(w.place) })];
    if (w.kind === 'draw') return [t('series:finalCard.drawTitle'), t('series:finalCard.drawLine')];
    if (w.kind === 'city') return [t('series:finalCard.cityTitle'), w.city ?? ''];
    const named = NAMED[w.kind];
    return [named.title, w.score != null && w.score > 0 ? named.unit(w.score, null) : named.short];
}

function statValue(st: FinalStat, t: T): string {
    if (st.key === 'top') return t('series:finalCard.stat.top', { n: seriesNum(st.value) });
    if (st.key === 'run') return `${kmText(st.value)} km`;
    return seriesNum(st.value);
}

function statLabel(st: FinalStat, total: number, t: T): string {
    switch (st.key) {
        case 'days': return t('series:finalCard.stat.days');
        case 'top': return t('series:finalCard.stat.topOf', { n: seriesNum(total) });
        case 'trophies': return t('series:finalCard.stat.trophies', { count: st.value });
        case 'gym': return t('series:finalCard.stat.gym', { count: st.value });
        case 'run': return t('series:finalCard.stat.run');
        case 'points': return t('series:finalCard.stat.points');
        default: return '';
    }
}

function kmText(km: number): string {
    return km.toLocaleString(getFormatLocale(), { maximumFractionDigits: km < 100 ? 1 : 0 });
}

function tileExtra(e: NonNullable<FinalTile['extra']>, t: T): string {
    if (e.unit === 'duration') return formatDuration(e.value);
    if (e.unit === 'km') return `${kmText(e.value)} km`;
    return t('series:finalCard.steps', { n: compactSteps(e.value, seriesNum) });
}

const styles = StyleSheet.create({
    root: { overflow: 'hidden', position: 'relative' },
    row: { flexDirection: 'row', alignItems: 'center' },
    between: { flexDirection: 'row', justifyContent: 'space-between' },
    season: { fontFamily: fontFamily.medium, color: TEXT },
    light: { fontFamily: fontFamily.light, color: TEXT, includeFontPadding: false },
    regular: { fontFamily: fontFamily.regular, color: TEXT },
    medium: { fontFamily: fontFamily.medium, color: TEXT },
    dim: { fontFamily: fontFamily.light, color: DIM },
    label: { fontFamily: fontFamily.regular, color: LABEL },
    labelStrong: { fontFamily: fontFamily.medium, color: LABEL },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: RULE },
});
