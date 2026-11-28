import { CATALOG_BY_SLUG } from '@/constants/activityCatalog';
import { fontFamily } from '@/constants/tokens';
import {
    MAX_CARD_RINGS,
    autoCheckInLabelKey,
    autoCheckInPlainKey,
    type CardState,
} from '@/lib/onboarding/card';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, Line, Path, Rect } from 'react-native-svg';

/**
 * The member card: the one object on screen for the whole of onboarding.
 *
 * Every answer adds something to it — the name is written on as it is typed,
 * each pick lights a ring, the home gym drops a pin on its map — and its gold
 * edge is the progress bar. Its main state is automatic check-ins: with
 * "Always" on the card is live (the ring around the gym pulses and sweeps);
 * anything less and it says so in plain words. That is deliberate. The four
 * permissions are not equals — Always is the one that decides whether a gym
 * visit with the app closed earns anything — so the card has one switch, not
 * four matching sockets.
 *
 * Drawn at a fixed 342 × 216 and scaled to the width it is given, so every
 * measurement below is in card units.
 */

const GOLD = '#E8D200';
const ON_GOLD = '#0a0a0a';
const CARD_W = 342;
const CARD_H = 216;
const RADIUS = 18;
/** Perimeter of the 340 × 214, r17 edge rect — the length the progress stroke runs. */
const EDGE = 2 * (340 - 34) + 2 * (214 - 34) + 2 * Math.PI * 17;
/** Where the gym sits on the card's map. */
const GYM_X = 258;
const GYM_Y = 88;

const AnimatedRect = Animated.createAnimatedComponent(Rect);

export type CardTarget = 'balance' | 'pin' | `ring:${number}`;
export interface CardRect { x: number; y: number; width: number; height: number }

export interface MemberCardHandle {
    /** Window rect of a part of the card, for something to fly into. */
    measure(target: CardTarget): Promise<CardRect | null>;
    /** One sweep of light across the face — the card acknowledging a change. */
    shine(): void;
}

/** A street grid for the card's map side. Seeded, so it is the same card every time. */
function useMapLines() {
    return useMemo(() => {
        let s = 7;
        const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
        const lines: { x1: number; y1: number; x2: number; y2: number; o: number; w: number }[] = [];
        for (let i = 0; i < 11; i++) {
            const y = rnd() * CARD_H;
            const a = -22 + rnd() * 44;
            lines.push({ x1: 140, y1: y, x2: 352, y2: y + Math.tan((a * Math.PI) / 180) * 212, o: 0.05 + rnd() * 0.07, w: rnd() < 0.3 ? 3.5 : 1.1 });
        }
        for (let i = 0; i < 8; i++) {
            const x = 160 + rnd() * 182;
            lines.push({ x1: x, y1: -10, x2: x + (rnd() - 0.5) * 70, y2: CARD_H + 10, o: 0.055, w: rnd() < 0.25 ? 3 : 1.1 });
        }
        return lines;
    }, []);
}

function MoveIcon({ slug, size, color }: { slug: string; size: number; color: string }) {
    const entry = CATALOG_BY_SLUG[slug];
    if (!entry) return <Ionicons name="ellipse" size={size} color={color} />;
    return entry.iconLib === 'material-community'
        ? <MaterialCommunityIcons name={entry.icon as any} size={size} color={color} />
        : <Ionicons name={entry.icon as any} size={size} color={color} />;
}

/** A value that pops (scales up from small) whenever `trigger` changes after mount. */
function usePop(trigger: unknown) {
    const scale = useRef(new Animated.Value(1)).current;
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        scale.setValue(0.4);
        Animated.spring(scale, { toValue: 1, friction: 5, tension: 140, useNativeDriver: true }).start();
    }, [trigger, scale]);
    return scale;
}

const MemberCard = forwardRef<MemberCardHandle, {
    state: CardState;
    /** How much of the card is built, 0–1 — the gold edge. */
    progress: number;
    /** Rendered width; the card keeps its 342 : 216 shape. */
    width: number;
    /** Motion off (reduce-motion, tests): the card is simply in its end state. */
    still?: boolean;
    testID?: string;
}>(function MemberCard({ state, progress, width, still = false, testID }, ref) {
    const { t } = useTranslation();
    const scale = width / CARD_W;
    const lines = useMapLines();

    // ── The card draws itself the first time it exists ────────────────────────
    const drawn = useRef(new Animated.Value(state.created ? 1 : 0)).current;
    const wasCreated = useRef(state.created);
    useEffect(() => {
        if (state.created === wasCreated.current) return;
        wasCreated.current = state.created;
        if (!state.created) { drawn.setValue(0); return; }
        if (still) { drawn.setValue(1); return; }
        Animated.timing(drawn, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: false }).start(() => shine());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.created, still]);

    // ── Gold edge = progress ──────────────────────────────────────────────────
    const edge = useRef(new Animated.Value(progress)).current;
    useEffect(() => {
        if (still) { edge.setValue(progress); return; }
        Animated.timing(edge, { toValue: progress, duration: 900, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }).start();
    }, [progress, still, edge]);

    // ── Sheen ─────────────────────────────────────────────────────────────────
    const sheen = useRef(new Animated.Value(0)).current;
    function shine() {
        if (still) return;
        sheen.setValue(0);
        Animated.timing(sheen, { toValue: 1, duration: 1100, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    }

    // ── Live: the gym's ring pulses and sweeps while Always is on ─────────────
    const live = state.auto === 'on';
    const sweep = useRef(new Animated.Value(0)).current;
    const pulse = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        if (!live || still) { sweep.setValue(0); pulse.setValue(0); return; }
        const a = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 3000, easing: Easing.linear, useNativeDriver: true }));
        const b = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 2400, easing: Easing.out(Easing.quad), useNativeDriver: true }));
        a.start(); b.start();
        return () => { a.stop(); b.stop(); };
    }, [live, still, sweep, pulse]);

    // ── Balance counts up to its new figure ───────────────────────────────────
    const [shownBalance, setShownBalance] = useState(state.balance);
    const balanceAnim = useRef(new Animated.Value(state.balance)).current;
    useEffect(() => {
        if (still) { setShownBalance(state.balance); balanceAnim.setValue(state.balance); return; }
        const id = balanceAnim.addListener(({ value }) => setShownBalance(Math.round(value)));
        Animated.timing(balanceAnim, { toValue: state.balance, duration: 600, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
        return () => balanceAnim.removeListener(id);
    }, [state.balance, still, balanceAnim]);
    const balancePop = usePop(state.balance);

    // ── Pin drops when the gym is set ─────────────────────────────────────────
    const pin = useRef(new Animated.Value(state.gymName ? 1 : 0)).current;
    useEffect(() => {
        if (!state.gymName) { pin.setValue(0); return; }
        if (still) { pin.setValue(1); return; }
        pin.setValue(0);
        Animated.spring(pin, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }).start();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.gymName, still]);

    const autoPop = usePop(state.auto);
    const healthPop = usePop(state.health);
    const alertsPop = usePop(state.alerts);
    const ringPops = [usePop(state.moves[0]?.slug), usePop(state.moves[1]?.slug), usePop(state.moves[2]?.slug)];

    // ── Flip ──────────────────────────────────────────────────────────────────
    const [flipped, setFlipped] = useState(false);
    const flip = useRef(new Animated.Value(0)).current;
    function toggleFlip() {
        if (!state.created) return;
        const next = !flipped;
        setFlipped(next);
        if (still) { flip.setValue(next ? 1 : 0); return; }
        Animated.timing(flip, { toValue: next ? 1 : 0, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    }
    // A change to what is on the front turns the card back over, so the thing
    // that just changed is the thing they are looking at.
    const frontSignature = `${state.gymName}|${state.auto}|${state.health}|${state.alerts}|${state.moves.map(m => m.slug).join(',')}`;
    useEffect(() => {
        if (!flipped) return;
        setFlipped(false);
        Animated.timing(flip, { toValue: 0, duration: still ? 0 : 450, useNativeDriver: true }).start();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frontSignature]);

    // ── Targets something can fly into ────────────────────────────────────────
    const balanceRef = useRef<View>(null);
    const pinRef = useRef<View>(null);
    const ringRefs = [useRef<View>(null), useRef<View>(null), useRef<View>(null)];
    useImperativeHandle(ref, () => ({
        shine,
        measure(target) {
            const node = target === 'balance' ? balanceRef.current
                : target === 'pin' ? pinRef.current
                : ringRefs[Number(target.split(':')[1])]?.current;
            return new Promise(resolve => {
                if (!node || typeof (node as any).measureInWindow !== 'function') { resolve(null); return; }
                (node as any).measureInWindow((x: number, y: number, w: number, h: number) => {
                    resolve(Number.isFinite(x) && w > 0 ? { x, y, width: w, height: h } : null);
                });
            });
        },
    }));

    const mapOn = state.location === 'on' || !!state.gymName;
    const autoKey = autoCheckInLabelKey(state);
    const autoPlainKey = autoCheckInPlainKey(state);
    const autoTone = state.location === 'off' ? 'off' : state.auto;
    const faceOpacity = drawn; // everything on the face arrives with the card
    const movesLabel = state.moves.map(m => CATALOG_BY_SLUG[m.slug]?.label ?? m.label).join(', ');

    const backCells: { label: string; value: string; tone: 'on' | 'off' | 'none' }[] = [
        { label: t('onboarding:card.back.gym'), value: state.gymName ?? t('onboarding:card.back.notSet'), tone: state.gymName ? 'on' : 'none' },
        { label: t('onboarding:card.back.auto'), value: autoTone === 'on' ? t('onboarding:card.back.on') : autoPlainKey ? t(autoPlainKey) : t('onboarding:card.back.notSet'), tone: autoTone === 'on' || autoTone === 'later' ? 'on' : autoTone === 'off' ? 'off' : 'none' },
        { label: t('onboarding:card.back.health'), value: state.health === 'on' ? t('onboarding:card.back.on') : state.health === 'off' ? t('onboarding:card.back.off') : t('onboarding:card.back.notSet'), tone: state.health === 'on' ? 'on' : state.health === 'off' ? 'off' : 'none' },
        { label: t('onboarding:card.back.alerts'), value: state.alerts === 'on' ? t('onboarding:card.back.on') : state.alerts === 'off' ? t('onboarding:card.back.off') : t('onboarding:card.back.notSet'), tone: state.alerts === 'on' ? 'on' : state.alerts === 'off' ? 'off' : 'none' },
        { label: t('onboarding:card.back.moves'), value: movesLabel || t('onboarding:card.back.notSet'), tone: movesLabel ? 'on' : 'none' },
        { label: t('onboarding:card.back.wearable'), value: state.wearable ?? t('onboarding:card.back.none'), tone: 'none' },
    ];

    return (
        <View style={{ width, height: CARD_H * scale }} testID={testID}>
            <Pressable
                onPress={toggleFlip}
                accessibilityRole="button"
                accessibilityLabel={t('onboarding:card.a11y', { name: state.name || t('onboarding:card.namePlaceholder'), balance: state.balance })}
                style={[styles.base, { left: (width - CARD_W) / 2, top: (CARD_H * scale - CARD_H) / 2, transform: [{ scale }] }]}
            >
                {/* ── Front ── */}
                <Animated.View
                    style={[
                        styles.face,
                        {
                            transform: [
                                { perspective: 1000 },
                                { rotateY: flip.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) },
                            ],
                        },
                    ]}
                >
                    <Animated.View style={[StyleSheet.absoluteFill, { opacity: drawn }]}>
                        <LinearGradient
                            colors={['#101010', '#151515', '#2a2310']}
                            locations={[0, 0.55, 1]}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={StyleSheet.absoluteFill}
                        />
                        {/* Fine engraving, bottom right */}
                        <Svg width={CARD_W} height={CARD_H} style={StyleSheet.absoluteFill}>
                            {Array.from({ length: 9 }, (_, i) => (
                                <Ellipse key={i} cx={330} cy={230} rx={60 + i * 22} ry={40 + i * 16} fill="none" stroke={GOLD} strokeOpacity={Math.max(0.01, 0.07 - i * 0.006)} strokeWidth={0.7} />
                            ))}
                        </Svg>
                    </Animated.View>

                    {/* Map side: appears with location or a home gym */}
                    {mapOn && (
                        <Animated.View style={[StyleSheet.absoluteFill, { opacity: faceOpacity }]} pointerEvents="none">
                            <Svg width={CARD_W} height={CARD_H} style={StyleSheet.absoluteFill}>
                                <Rect x={150} y={0} width={192} height={CARD_H} fill="#11140f" />
                                {lines.map((l, i) => (
                                    <Line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#fff" strokeOpacity={l.o} strokeWidth={l.w} />
                                ))}
                                <Path d="M150 180 C220 150 260 200 342 170" stroke="#0EA5E9" strokeOpacity={0.18} strokeWidth={7} fill="none" />
                                <Circle cx={GYM_X} cy={GYM_Y} r={30} fill={GOLD} fillOpacity={0.05} stroke={GOLD} strokeOpacity={0.35} strokeDasharray="3 3" />
                                <Circle cx={GYM_X} cy={GYM_Y} r={3.5} fill={GOLD} fillOpacity={0.45} />
                            </Svg>
                            {/* Fade the map into the card's left side */}
                            <LinearGradient
                                colors={['#121212', '#121212', 'rgba(18,18,18,0)']}
                                locations={[0, 0.3, 0.62]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 0 }}
                                style={StyleSheet.absoluteFill}
                            />
                            {live && (
                                <>
                                    <Animated.View
                                        style={[
                                            styles.pulse,
                                            {
                                                opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0] }),
                                                transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.5] }) }],
                                            },
                                        ]}
                                    />
                                    <Animated.View
                                        style={[
                                            styles.sweepBox,
                                            { transform: [{ rotate: sweep.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
                                        ]}
                                    >
                                        <Svg width={60} height={60}>
                                            <Path d="M30 30 L30 0 A30 30 0 0 1 56 15 Z" fill={GOLD} fillOpacity={0.16} />
                                        </Svg>
                                    </Animated.View>
                                </>
                            )}
                        </Animated.View>
                    )}

                    <Animated.View style={[StyleSheet.absoluteFill, { opacity: faceOpacity }]}>
                        <Text style={styles.wordmark}>POWR</Text>
                        <View style={styles.tier}><Text style={styles.tierText}>{t('onboarding:card.level', { level: 1 })}</Text></View>

                        {/* Rings: one per pick */}
                        <View style={styles.rings}>
                            {Array.from({ length: MAX_CARD_RINGS }, (_, i) => {
                                const move = state.moves[i];
                                return (
                                    <Animated.View
                                        key={i}
                                        ref={ringRefs[i] as any}
                                        collapsable={false}
                                        style={[styles.ring, move && styles.ringOn, { transform: [{ scale: ringPops[i] }] }]}
                                    >
                                        {move && <MoveIcon slug={move.slug} size={15} color="#fff" />}
                                    </Animated.View>
                                );
                            })}
                        </View>

                        {/* The quieter connections, and the streak they feed */}
                        <View style={styles.marks}>
                            <Animated.View style={[styles.mark, state.health === 'on' && styles.markOn, state.health === 'off' && styles.markOff, { transform: [{ scale: healthPop }] }]}>
                                <Ionicons name="heart" size={10} color={state.health === 'on' ? ON_GOLD : state.health === 'off' ? 'rgba(230,90,90,0.85)' : 'rgba(255,255,255,0.3)'} />
                            </Animated.View>
                            <Animated.View style={[styles.mark, state.alerts === 'on' && styles.markOn, state.alerts === 'off' && styles.markOff, { transform: [{ scale: alertsPop }] }]}>
                                <Ionicons name="notifications" size={10} color={state.alerts === 'on' ? ON_GOLD : state.alerts === 'off' ? 'rgba(230,90,90,0.85)' : 'rgba(255,255,255,0.3)'} />
                            </Animated.View>
                            {state.streak > 0 && (
                                <View style={styles.streak}>
                                    <View style={styles.streakDot} />
                                    <Text style={styles.streakText}>{t('onboarding:card.streak', { count: state.streak })}</Text>
                                </View>
                            )}
                        </View>

                        {/* Home gym and its check-in state */}
                        {!!state.gymName && (
                            <View style={styles.gymTagWrap} pointerEvents="none">
                                <View style={styles.gymTag}><Text style={styles.gymTagText} numberOfLines={1}>{state.gymName.toUpperCase()}</Text></View>
                            </View>
                        )}
                        <Animated.View
                            ref={pinRef as any}
                            collapsable={false}
                            pointerEvents="none"
                            style={[
                                styles.pin,
                                {
                                    opacity: pin,
                                    transform: [{ translateY: pin.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) }],
                                },
                            ]}
                        >
                            <Svg width={18} height={24} viewBox="0 0 18 24">
                                <Path d="M9 23.5S0 15.6 0 8.6a9 9 0 0 1 18 0C18 15.6 9 23.5 9 23.5z" fill={GOLD} />
                                <Circle cx={9} cy={8.6} r={3.2} fill="#0d0d0d" />
                            </Svg>
                        </Animated.View>
                        {!!autoKey && (
                            <View style={styles.autoWrap} pointerEvents="none">
                                <Animated.View
                                    style={[
                                        styles.auto,
                                        autoTone === 'on' && styles.autoOn,
                                        autoTone === 'later' && styles.autoLater,
                                        { transform: [{ scale: autoPop }] },
                                    ]}
                                >
                                    <Text style={[styles.autoText, autoTone === 'on' && styles.autoTextOn, autoTone === 'later' && styles.autoTextLater]} numberOfLines={1}>
                                        {t(autoKey)}
                                    </Text>
                                </Animated.View>
                            </View>
                        )}

                        <Text style={[styles.name, !state.name && styles.namePlaceholder]} numberOfLines={1}>
                            {state.name || t('onboarding:card.namePlaceholder')}
                        </Text>
                        <Text style={styles.handle} numberOfLines={1}>@{state.handle || t('onboarding:card.handlePlaceholder')}</Text>

                        <View style={styles.balance} ref={balanceRef as any} collapsable={false}>
                            <Text style={styles.balanceLabel}>POWR</Text>
                            <Animated.Text style={[styles.balanceValue, { transform: [{ scale: balancePop.interpolate({ inputRange: [0.4, 1], outputRange: [1.12, 1] }) }] }]}>
                                {shownBalance}
                            </Animated.Text>
                        </View>
                    </Animated.View>

                    {/* Edge: a dashed outline until the card exists, then the gold progress stroke */}
                    <Svg width={CARD_W} height={CARD_H} style={StyleSheet.absoluteFill} pointerEvents="none">
                        <Rect
                            x={1} y={1} width={340} height={214} rx={17} fill="none"
                            stroke="#fff" strokeOpacity={state.created ? 0.08 : 0.22}
                            strokeWidth={1} strokeDasharray={state.created ? undefined : '3 4'}
                        />
                        <AnimatedRect
                            x={1} y={1} width={340} height={214} rx={17} fill="none"
                            stroke={GOLD} strokeWidth={1.6} strokeLinecap="round"
                            strokeDasharray={`${EDGE} ${EDGE}`}
                            strokeDashoffset={Animated.multiply(edge, drawn).interpolate({ inputRange: [0, 1], outputRange: [EDGE, 0] }) as any}
                        />
                    </Svg>

                    {/* Sheen */}
                    <Animated.View
                        pointerEvents="none"
                        style={[
                            styles.sheen,
                            {
                                opacity: sheen.interpolate({ inputRange: [0, 0.05, 0.9, 1], outputRange: [0, 1, 1, 0] }),
                                transform: [
                                    { translateX: sheen.interpolate({ inputRange: [0, 1], outputRange: [-200, CARD_W + 80] }) },
                                    { skewX: '-18deg' },
                                ],
                            },
                        ]}
                    >
                        <LinearGradient
                            colors={['rgba(232,210,0,0)', 'rgba(232,210,0,0.16)', 'rgba(255,255,255,0.10)', 'rgba(255,255,255,0)']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={StyleSheet.absoluteFill}
                        />
                    </Animated.View>
                </Animated.View>

                {/* ── Back: what they switched on, in words ── */}
                <Animated.View
                    pointerEvents={flipped ? 'auto' : 'none'}
                    style={[
                        styles.face,
                        styles.back,
                        {
                            // Static, not `drawn`: this view's transform runs on the
                            // native driver and a view cannot mix the two.
                            opacity: state.created ? 1 : 0,
                            transform: [
                                { perspective: 1000 },
                                { rotateY: flip.interpolate({ inputRange: [0, 1], outputRange: ['180deg', '360deg'] }) },
                            ],
                        },
                    ]}
                >
                    <LinearGradient
                        colors={['#2a2310', '#151515', '#101010']}
                        locations={[0, 0.45, 1]}
                        start={{ x: 0, y: 1 }}
                        end={{ x: 1, y: 0 }}
                        style={StyleSheet.absoluteFill}
                    />
                    <View style={styles.backTop}>
                        <Text style={styles.backWordmark}>POWR</Text>
                        <Text style={styles.backHandle} numberOfLines={1}>{state.handle ? `@${state.handle}` : ''}</Text>
                    </View>
                    <LinearGradient colors={[GOLD, 'rgba(232,210,0,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.backRule} />
                    <View style={styles.backGrid}>
                        {backCells.map(cell => (
                            <View key={cell.label} style={styles.backCell}>
                                <Text style={styles.backLabel} numberOfLines={1}>{cell.label}</Text>
                                <Text
                                    style={[styles.backValue, cell.tone === 'on' && { color: GOLD }, cell.tone === 'off' && { color: 'rgba(230,90,90,0.9)' }]}
                                    numberOfLines={1}
                                >
                                    {cell.value}
                                </Text>
                            </View>
                        ))}
                    </View>
                    <Text style={styles.backFoot}>{t('onboarding:card.back.foot')}</Text>
                </Animated.View>
            </Pressable>
        </View>
    );
});

export default MemberCard;

const styles = StyleSheet.create({
    base: { position: 'absolute', width: CARD_W, height: CARD_H },
    face: {
        ...StyleSheet.absoluteFillObject,
        borderRadius: RADIUS,
        overflow: 'hidden',
        backfaceVisibility: 'hidden',
    },
    back: {
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.4)',
        paddingHorizontal: 18,
        paddingVertical: 15,
    },
    wordmark: { position: 'absolute', left: 20, top: 16, color: GOLD, fontFamily: fontFamily.bold, fontWeight: '700', fontSize: 13.5, letterSpacing: 4 },
    tier: {
        position: 'absolute', right: 16, top: 14,
        paddingHorizontal: 9, paddingVertical: 3, borderRadius: 20,
        backgroundColor: 'rgba(232,210,0,0.10)', borderWidth: 1, borderColor: 'rgba(232,210,0,0.25)',
    },
    tierText: { color: GOLD, fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 8.5, letterSpacing: 1.5 },
    rings: { position: 'absolute', left: 20, top: 50, flexDirection: 'row', gap: 8 },
    ring: {
        width: 30, height: 30, borderRadius: 15,
        borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.2)', borderStyle: 'dashed',
        alignItems: 'center', justifyContent: 'center',
    },
    ringOn: { borderWidth: 2.5, borderColor: GOLD, borderStyle: 'solid' },
    marks: { position: 'absolute', left: 20, top: 92, flexDirection: 'row', alignItems: 'center', gap: 6 },
    mark: {
        width: 18, height: 18, borderRadius: 9,
        borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', borderStyle: 'dashed',
        alignItems: 'center', justifyContent: 'center',
    },
    markOn: { backgroundColor: GOLD, borderColor: GOLD, borderStyle: 'solid' },
    markOff: { borderColor: 'rgba(230,90,90,0.5)', borderStyle: 'solid' },
    streak: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 4 },
    streakDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#f97316' },
    streakText: { color: 'rgba(255,255,255,0.55)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 8, letterSpacing: 1.3 },
    gymTagWrap: { position: 'absolute', left: GYM_X - 80, width: 160, top: 37, alignItems: 'center' },
    gymTag: {
        maxWidth: 160, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 20,
        backgroundColor: 'rgba(13,13,13,0.8)', borderWidth: 1, borderColor: 'rgba(232,210,0,0.3)',
    },
    gymTagText: { color: GOLD, fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 7.5, letterSpacing: 1.1 },
    pin: { position: 'absolute', left: GYM_X - 9, top: GYM_Y - 24, width: 18, height: 24 },
    pulse: {
        position: 'absolute', left: GYM_X - 30, top: GYM_Y - 30, width: 60, height: 60, borderRadius: 30,
        borderWidth: 1, borderColor: 'rgba(232,210,0,0.5)',
    },
    sweepBox: { position: 'absolute', left: GYM_X - 30, top: GYM_Y - 30, width: 60, height: 60 },
    autoWrap: { position: 'absolute', left: GYM_X - 84, width: 168, top: 124, alignItems: 'center' },
    auto: {
        paddingHorizontal: 8, paddingVertical: 3, borderRadius: 20,
        borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(13,13,13,0.85)',
    },
    autoOn: { backgroundColor: GOLD, borderColor: GOLD },
    autoLater: { borderColor: 'rgba(232,210,0,0.7)', borderStyle: 'dashed' },
    autoText: { color: 'rgba(255,255,255,0.55)', fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 7.5, letterSpacing: 1.1 },
    autoTextOn: { color: ON_GOLD },
    autoTextLater: { color: GOLD },
    name: {
        position: 'absolute', left: 20, bottom: 38, maxWidth: 190,
        color: '#F2F2F2', fontFamily: fontFamily.regular, fontWeight: '400', fontSize: 16, letterSpacing: 2.5, textTransform: 'uppercase',
    },
    namePlaceholder: { color: 'rgba(255,255,255,0.18)' },
    handle: { position: 'absolute', left: 20, bottom: 20, maxWidth: 190, color: 'rgba(255,255,255,0.5)', fontFamily: fontFamily.light, fontSize: 10.5, letterSpacing: 0.8 },
    balance: { position: 'absolute', right: 20, bottom: 14, alignItems: 'flex-end' },
    balanceLabel: { color: 'rgba(255,255,255,0.28)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 8, letterSpacing: 2 },
    balanceValue: { color: GOLD, fontFamily: fontFamily.extraLight, fontWeight: '200', fontSize: 34, lineHeight: 36, letterSpacing: -1.5, fontVariant: ['tabular-nums'] },
    sheen: { position: 'absolute', top: -40, bottom: -40, left: 0, width: 130 },
    backTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    backWordmark: { color: GOLD, fontFamily: fontFamily.bold, fontWeight: '700', fontSize: 11, letterSpacing: 4 },
    backHandle: { color: 'rgba(255,255,255,0.3)', fontFamily: fontFamily.medium, fontSize: 9, letterSpacing: 1.5 },
    backRule: { height: 1, marginTop: 9, marginBottom: 11, opacity: 0.5 },
    backGrid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', rowGap: 9 },
    backCell: { width: '50%', paddingRight: 10 },
    backLabel: { color: 'rgba(255,255,255,0.3)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 7.5, letterSpacing: 1.4 },
    backValue: { color: '#F2F2F2', fontFamily: fontFamily.light, fontWeight: '300', fontSize: 12 },
    backFoot: { color: 'rgba(255,255,255,0.28)', fontFamily: fontFamily.medium, fontSize: 7.5, letterSpacing: 1.5 },
});
