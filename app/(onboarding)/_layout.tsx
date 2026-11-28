import GeometricBackground from '@/components/GeometricBackground';
import CardFlightLayer, {
    COIN_SIZE,
    Coin,
    FlyingIcon,
    ICON_SIZE,
    type FlightLayerHandle,
} from '@/components/onboarding/CardFlightLayer';
import MemberCard, { type MemberCardHandle } from '@/components/onboarding/MemberCard';
import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { OnboardingCardProvider } from '@/components/onboarding/OnboardingCardProvider';
import { fontFamily } from '@/constants/tokens';
import { useAuth } from '@/context/AuthContext';
import {
    ONBOARDING_DOT_COUNT,
    ONBOARDING_FINALE,
    ONBOARDING_STEPS,
    cardProgressFor,
    type OnboardingRoute,
} from '@/lib/onboarding/flow';
import { Ionicons } from '@expo/vector-icons';
import { Stack, usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    AccessibilityInfo,
    Animated,
    Easing,
    Keyboard,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    View,
    useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The frame every onboarding step shares: back, the seven progress segments,
 * and the member card. The steps themselves render underneath, in a stack
 * that cross-fades — so the card is drawn exactly once and never leaves the
 * screen, and moving on changes what is under it rather than the page.
 *
 * (Sign-in and the welcome film sit outside this group: there is no member,
 * so there is no card yet.)
 */

const GOLD = '#E8D200';

/** Steps that need the room more than the card does: a grid, a map, a chart. */
const COMPACT_ROUTES = new Set<string>(['/onboarding-activities', '/onboarding-gym', '/onboarding-health']);

const STEP_LABEL_KEYS: Record<string, string> = {
    '/onboarding-profile': 'onboarding:steps.you',
    '/onboarding-activities': 'onboarding:steps.move',
    '/onboarding-gym': 'onboarding:steps.gym',
    '/onboarding-permission-background': 'onboarding:steps.auto',
    '/onboarding-health': 'onboarding:steps.connect',
    '/onboarding-notifications': 'onboarding:steps.alerts',
    '/onboarding-achievement': 'onboarding:steps.done',
};

function OnboardingChrome() {
    const pathname = usePathname();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation();
    const { width, height } = useWindowDimensions();
    const { session } = useAuth();
    const card = useOnboardingCard();

    const cardRef = useRef<MemberCardHandle>(null);
    const layerRef = useRef<FlightLayerHandle>(null);

    // ── Motion preference ─────────────────────────────────────────────────────
    const [still, setStill] = useState(false);
    useEffect(() => {
        let alive = true;
        AccessibilityInfo.isReduceMotionEnabled?.().then(v => { if (alive) setStill(!!v); }).catch(() => {});
        const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => setStill(!!v));
        return () => { alive = false; sub?.remove?.(); };
    }, []);

    // ── Keyboard: the card steps back so the field being typed in stays visible ─
    const [keyboardUp, setKeyboardUp] = useState(false);
    useEffect(() => {
        const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardUp(true));
        const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardUp(false));
        return () => { show.remove(); hide.remove(); };
    }, []);

    // ── The card exists from the first step in this group ─────────────────────
    const cardApi = useRef(card);
    cardApi.current = card;
    useEffect(() => {
        // A beat after the frame appears, so it is seen drawing itself.
        const timer = setTimeout(() => cardApi.current.patch({ created: true }), 250);
        return () => clearTimeout(timer);
    }, []);

    // Rebuild the card from what is really stored, then the one-time welcome
    // bonus (idempotent server-side), then the ledger's own balance. In that
    // order: the bonus must land before the balance is read, or a read that
    // already includes it would be counted twice.
    const userId = session?.user?.id;
    useEffect(() => {
        if (!userId) return;
        let alive = true;
        (async () => {
            await cardApi.current.hydrate();
            if (!alive) return;
            await cardApi.current.award('signup');
            if (!alive) return;
            await cardApi.current.settleBalance();
        })();
        return () => { alive = false; };
    }, [userId]);

    // ── Flights into the card ─────────────────────────────────────────────────
    useEffect(() => {
        cardApi.current.registerFlights({
            async coin(from, amount) {
                const to = await cardRef.current?.measure('balance') ?? null;
                // No control to fly from (the welcome bonus): rise from just under the balance.
                const origin = from ?? (to ? { x: to.x, y: to.y + 90, width: to.width, height: to.height } : null);
                await layerRef.current?.fly({ from: origin, to, size: COIN_SIZE, duration: 700, render: () => <Coin amount={amount} /> });
            },
            async icon(from, target, render) {
                const to = await cardRef.current?.measure(target) ?? null;
                await layerRef.current?.fly({ from, to, size: ICON_SIZE, render: () => <FlyingIcon>{render()}</FlyingIcon> });
            },
            shine() { cardRef.current?.shine(); },
        });
        return () => cardApi.current.registerFlights(null);
    }, []);

    // ── Card size: full, compact for the busy steps, smaller still while typing ─
    const fullWidth = Math.min(width - 48, 380);
    const shortScreen = height < 740;
    const sizeFor = keyboardUp ? 0.6 : (COMPACT_ROUTES.has(pathname) ? 0.8 : 1) * (shortScreen ? 0.86 : 1);
    const sizeNative = useRef(new Animated.Value(sizeFor)).current;
    const sizeLayout = useRef(new Animated.Value(sizeFor)).current;
    useEffect(() => {
        if (still) { sizeNative.setValue(sizeFor); sizeLayout.setValue(sizeFor); return; }
        const config = { toValue: sizeFor, duration: 450, easing: Easing.out(Easing.cubic) };
        Animated.parallel([
            Animated.timing(sizeNative, { ...config, useNativeDriver: true }),
            Animated.timing(sizeLayout, { ...config, useNativeDriver: false }),
        ]).start();
    }, [sizeFor, still, sizeNative, sizeLayout]);
    const cardHeight = (216 / 342) * fullWidth;

    // ── Where we are ──────────────────────────────────────────────────────────
    const stepIndex = (ONBOARDING_STEPS as readonly string[]).indexOf(pathname);
    const isFinale = pathname === ONBOARDING_FINALE;
    const progress = cardProgressFor(pathname);
    const labelKey = STEP_LABEL_KEYS[pathname];

    function goBack() {
        if (card.backLocked) return;
        if (router.canGoBack()) { router.back(); return; }
        // Deep-linked or resumed into the middle: there is no history, so step
        // back through the flow itself.
        const prev: OnboardingRoute = stepIndex > 0 ? ONBOARDING_STEPS[stepIndex - 1] : '/onboarding-account';
        router.replace(prev);
    }

    return (
        <View style={styles.root}>
            <GeometricBackground />

            <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
                {card.backLocked ? (
                    <View style={styles.back} />
                ) : (
                    <Pressable style={styles.back} onPress={goBack} hitSlop={16} accessibilityRole="button" accessibilityLabel={t('common:actions.back')} testID="onboarding-back">
                        <Ionicons name="chevron-back" size={24} color="rgba(255,255,255,0.55)" />
                    </Pressable>
                )}
                <View style={styles.segments} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: ONBOARDING_DOT_COUNT, now: isFinale ? ONBOARDING_DOT_COUNT : Math.max(0, stepIndex) + 1 }}>
                    {Array.from({ length: ONBOARDING_DOT_COUNT }, (_, i) => (
                        <View key={i} style={[styles.segment, (isFinale || i <= stepIndex) && styles.segmentOn]} />
                    ))}
                </View>
                {!!labelKey && <Text style={styles.stepLabel} numberOfLines={1}>{t(labelKey)}</Text>}
            </View>

            <Animated.View
                style={[
                    styles.cardZone,
                    { height: sizeLayout.interpolate({ inputRange: [0, 1], outputRange: [10, cardHeight + 10] }) },
                ]}
            >
                <Animated.View style={{ transform: [{ scale: sizeNative }] }}>
                    <MemberCard ref={cardRef} state={card.state} progress={progress} width={fullWidth} still={still} testID="member-card" />
                </Animated.View>
            </Animated.View>

            {!keyboardUp && (
                <View style={[styles.under, { width: fullWidth }]}>
                    <Text style={styles.underText}>
                        {t('onboarding:card.built', { percent: Math.round(progress * 100) })}
                    </Text>
                    {card.state.created && <Text style={styles.underText}>{t('onboarding:card.flipHint')}</Text>}
                </View>
            )}

            <View style={styles.steps}>
                <Stack
                    screenOptions={{
                        headerShown: false,
                        animation: 'fade',
                        contentStyle: { backgroundColor: 'transparent' },
                    }}
                />
            </View>

            <CardFlightLayer ref={layerRef} still={still} />
        </View>
    );
}

export default function OnboardingLayout() {
    return (
        <OnboardingCardProvider>
            <OnboardingChrome />
        </OnboardingCardProvider>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#0d0d0d' },
    top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingBottom: 10 },
    back: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
    segments: { flex: 1, flexDirection: 'row', gap: 4 },
    segment: { flex: 1, height: 2, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.1)' },
    segmentOn: { backgroundColor: GOLD },
    stepLabel: { color: 'rgba(255,255,255,0.3)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 9.5, letterSpacing: 2, textTransform: 'uppercase' },
    cardZone: { alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
    under: { alignSelf: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 2, marginBottom: 12 },
    underText: { color: 'rgba(255,255,255,0.28)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 9, letterSpacing: 1.8, textTransform: 'uppercase' },
    steps: { flex: 1 },
});
