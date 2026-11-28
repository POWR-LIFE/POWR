import HealthDataScene from '@/components/onboarding/HealthDataScene';
import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { Body, Eyebrow, Headline, PrimaryButton, QuietLink, Tray } from '@/components/onboarding/Tray';
import { fontFamily } from '@/constants/tokens';
import { androidHealthConnectStatus, useHealthData } from '@/hooks/useHealthData';
import { useHealthProviders } from '@/hooks/useHealthProviders';
import { syncHistoricalHealthData, setOnboardingOwnsBackfill, type DaySyncResult } from '@/lib/api/onboardingSync';
import { getNativeProviderId } from '@/lib/health/providers';
import { recordHealthOnboardingDeclined } from '@/lib/healthPrompt';
import { getFormatLocale } from '@/lib/i18n';
import { logAsk } from '@/lib/onboarding/asks';
import { nextRoute } from '@/lib/onboarding/flow';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Animated, Easing, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const GOLD = '#E8D200';
const BORDER = 'rgba(255,255,255,0.08)';

const NEXT_SCREEN = nextRoute('/onboarding-health')!;

interface HealthSource {
    id: string;
    name: string;
    /** This source uses the native health platform (HealthKit / Health Connect) */
    native?: boolean;
    /** Platforms this source appears on; omit = all */
    platforms?: ('ios' | 'android')[];
}

// This step is the phone-health baseline everyone should have. Wearables are
// an optional row once it is connected, opening /onboarding-wearables.
const HEALTH_SOURCES: HealthSource[] = [
    { id: 'apple-health',    name: 'Apple Health',    native: true,  platforms: ['ios'] },
    { id: 'health-connect',  name: 'Health Connect',  native: true,  platforms: ['android'] },
];

function getVisibleSources(): HealthSource[] {
    const os = Platform.OS as string;
    return HEALTH_SOURCES.filter(s => !s.platforms || s.platforms.includes(os as 'ios' | 'android'));
}

// The full logo map stays: the primary-source picker below lists ANY connected
// provider, including wearables connected on the side trip.
const BASE = 'https://wjvvujnicwkruaeibttt.supabase.co/storage/v1/object/public/partner-logos';
const BRAND_LOGOS: Record<string, string> = {
    'apple-health':  `${BASE}/apple.png`,
    'fitbit':        `${BASE}/fitbit.png`,
    'garmin':        `${BASE}/garmin.png`,
    'whoop':         `${BASE}/whoop.png`,
    'polar':         `${BASE}/polar-logo.svg`,
    'oura':          `${BASE}/oura_logo.png`,
    'huawei':        `${BASE}/huawei-Logo.png`,
    'strava':        `${BASE}/strava-logo.png`,
    'coros':         `${BASE}/coros-logo.png`,
    'withings':      `${BASE}/withings-logo.png`,
    'peloton':       `${BASE}/pelaton-logo.png`,
    'zepp':          `${BASE}/zepp-logo.png`,
    'technogym':     `${BASE}/technogym-logo.png`,
    'suunto':        `${BASE}/suunto-logo.png`,
    'wahoo':         `${BASE}/wahoo-logo.jpeg`,
    'zwift':         `${BASE}/zwift-logo.png`,
    'concept2':      `${BASE}/concept-two.png`,
    'ifit':          `${BASE}/ifit-logo.png`,
    'underarmour':   `${BASE}/under-armour-logo.png`,
    'samsung-health':`${BASE}/samsung-health-logo.png`,
};

/** The four brands shown in the optional wearables row; the rest are one tap away. */
const WEARABLE_ROW = ['garmin', 'whoop', 'oura', 'fitbit'] as const;

function BrandIcon({ id, size = 24 }: { id: string; size?: number }) {
    const logoUrl = BRAND_LOGOS[id];
    if (logoUrl) {
        return (
            <Image
                source={{ uri: logoUrl }}
                style={{ width: size, height: size }}
                contentFit="contain"
            />
        );
    }
    if (id === 'health-connect') {
        return <MaterialCommunityIcons name="heart-pulse" size={22} color="#fff" />;
    }
    return <MaterialCommunityIcons name="watch-variant" size={20} color="#fff" />;
}

/** One-letter weekday for a YYYY-MM-DD, in the member's language. */
function dayLetter(dateStr: string): string {
    const d = new Date(dateStr + 'T12:00:00');
    return d.toLocaleDateString(getFormatLocale(), { weekday: 'narrow' });
}

const BAR_MAX = 64;

/** One day of the week that was just read in: a bar that rises, and what it earned. */
function DayBar({ day, peak, onLanded }: { day: DaySyncResult; peak: number; onLanded: (node: View | null) => void }) {
    const grow = useRef(new Animated.Value(0)).current;
    const ref = useRef<View>(null);
    useEffect(() => {
        Animated.timing(grow, { toValue: 1, duration: 450, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(() => onLanded(ref.current));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // Height follows what the day earned; a day with steps but no points still shows a sliver.
    const weight = day.points > 0 ? day.points / Math.max(peak, 1) : day.steps >= 1000 ? 0.12 : 0;
    const height = Math.max(weight > 0 ? 6 : 2, Math.round(weight * BAR_MAX));
    return (
        <View style={weekStyles.col}>
            <Text style={[weekStyles.points, day.points <= 0 && { opacity: 0 }]}>+{day.points}</Text>
            <Animated.View
                ref={ref as any}
                collapsable={false}
                style={[
                    weekStyles.bar,
                    weight <= 0 && weekStyles.barEmpty,
                    { height: grow.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) },
                ]}
            />
            <Text style={weekStyles.letter}>{dayLetter(day.date)}</Text>
        </View>
    );
}

export default function OnboardingHealthScreen() {
    // This screen owns the history sync (it draws the week as it arrives), so
    // the silent backfill stays out of the way. Released on the next step.
    useFocusEffect(useCallback(() => { setOnboardingOwnsBackfill(true); }, []));

    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation();
    const health = useHealthData();
    const providers = useHealthProviders();
    const card = useOnboardingCard();
    const { patch, award, earn, lockBack, settleBalance } = card;
    // Re-read provider state when this screen regains focus — the wearables
    // side trip returns here after writing `health_provider_connections`.
    useFocusEffect(
        useCallback(() => { providers.refresh(); }, [providers.refresh]),
    );
    const visibleSources = getVisibleSources();
    const [stepsToday, setStepsToday] = useState<number | null>(null);
    const connectRef = useRef<View>(null);

    // Sync state
    const [syncing, setSyncing] = useState(false);
    const [syncComplete, setSyncComplete] = useState(false);
    const [syncedDays, setSyncedDays] = useState<DaySyncResult[]>([]);
    const [syncResult, setSyncResult] = useState<{
        totalSessions: number;
        totalPoints: number;
        streakDays: number;
        activeDates: string[];
    } | null>(null);

    // Once authorized, fetch today's steps as proof the connection works
    useEffect(() => {
        if (health.isAuthorized) {
            health.getStepsToday().then(setStepsToday);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [health.isAuthorized]);

    /** Returns true if a native source is connected via the health platform */
    function isNativeConnected(source: HealthSource): boolean {
        return !!source.native && health.isAuthorized;
    }

    async function handleConnect(source: HealthSource) {
        if (health.isAuthorized) return; // already connected
        // On Android, check Health Connect is actually installed first.
        if (Platform.OS === 'android' && source.id === 'health-connect') {
            const status = await androidHealthConnectStatus();
            // Expo Go can't load the native module at all — installing Health
            // Connect wouldn't help, so say what's actually wrong (dev-only).
            if (status === 'module_missing') {
                Alert.alert(
                    t('health:devBuild.title'),
                    t('health:devBuild.body'),
                );
                return;
            }
            if (status === 'needs_install' || status === 'unsupported') {
                setShowHealthConnectInstall(true);
                return;
            }
        }
        logAsk('health', 'tapped');
        const result = await health.requestPermissions();
        logAsk('health', 'answered', { answer: result ? 'granted' : 'refused' });
        // Persist the connection on the user profile so settings + sync see it.
        if (result) {
            const nativeId = getNativeProviderId();
            if (nativeId) {
                try { await providers.connect(nativeId); }
                catch (e) { console.warn('[Onboarding] persist provider failed:', e); }
            }
        } else {
            patch({ health: 'off' });
        }
    }

    // One-time +20 POWR for connecting phone health data. Idempotent server-side,
    // and effect-driven so the Samsung-sheet path (which authorises Health Connect
    // on the wearables side trip) still earns it when this screen mounts connected.
    const healthBonusFired = useRef(false);
    useEffect(() => {
        if (health.isAuthorized && !healthBonusFired.current) {
            healthBonusFired.current = true;
            patch({ health: 'on' });
            award('health_connection', connectRef.current).catch(() => {});
        }
    }, [health.isAuthorized, patch, award]);

    // ── The week pours in as soon as health is connected ──────────────────────
    // (It used to wait for a second tap on CONTINUE, then leave by itself.)
    const syncStarted = useRef(false);
    const pendingEarns = useRef<Promise<void>[]>([]);
    useEffect(() => {
        if (!health.isAuthorized || syncStarted.current) return;
        syncStarted.current = true;
        setSyncing(true);
        lockBack(true); // don't navigate away mid-sync
        (async () => {
            try {
                const weekData = await health.getWeekHistory();
                const result = await syncHistoricalHealthData(weekData, (day) => {
                    setSyncedDays(prev => [...prev, day]);
                });
                setSyncResult(result);
                if (result.streakDays > 0) patch({ streak: result.streakDays });
            } catch (err) {
                console.error('[Onboarding] Sync failed:', err);
            } finally {
                setSyncing(false);
                setSyncComplete(true);
                lockBack(false);
                // The bars fly in each day's estimate. Once the last of them has
                // landed, replace the running tally with the ledger's own figure —
                // in that order, or a coin landing late would be counted on top.
                await new Promise(resolve => setTimeout(resolve, 900));
                await Promise.allSettled(pendingEarns.current);
                settleBalance().catch(() => {});
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [health.isAuthorized]);
    useEffect(() => () => lockBack(false), [lockBack]);

    function handleContinue() {
        if (syncResult && (syncResult.streakDays > 0 || syncResult.totalSessions > 0)) {
            router.push({
                pathname: NEXT_SCREEN,
                params: {
                    streakDays: String(syncResult.streakDays),
                    totalSessions: String(syncResult.totalSessions),
                    activeDays: String(syncResult.activeDates.length),
                },
            });
        } else {
            router.push(NEXT_SCREEN);
        }
    }

    const [showHealthConnectInstall, setShowHealthConnectInstall] = useState(false);
    const [showPrimaryPicker, setShowPrimaryPicker] = useState(false);

    // The primary CTA is CONNECT until health access is granted — CONTINUE only
    // appears once connected. The quiet escape link is revealed only after a
    // connect attempt fails (denied / burned dialog / no native health layer —
    // the CTA marks the attempt either way), so nobody can dead-end here but
    // untouched users see no way to skip. This is the one ask nobody quits on
    // (51 of 56 connect), so it is kept exactly as it was.
    const nativeSource = visibleSources[0] ?? null;
    const mustConnect = !!nativeSource && !health.isAuthorized;
    const [attemptedConnect, setAttemptedConnect] = useState(false);
    const askLogged = useRef(false);
    useEffect(() => {
        if (mustConnect && !askLogged.current) { askLogged.current = true; logAsk('health', 'shown'); }
    }, [mustConnect]);

    // A connected wearable changes the pitch (the phone is the steps layer,
    // not a duplicate of the watch) and replaces the "also wear one?" row.
    const wearableRow = providers.rows.find(r => !!r.connection && !r.meta.native);
    const hasWearable = !!wearableRow;
    useEffect(() => { if (wearableRow) patch({ wearable: wearableRow.meta.name }); }, [wearableRow, patch]);

    // Smart default for primary: dedicated wearables first, then phone health.
    const PROVIDER_PRIORITY = ['fitbit', 'strava', 'whoop', 'oura', 'garmin', 'polar', 'coros', 'suunto', 'wahoo', 'huawei', 'zepp', 'withings', 'peloton', 'technogym', 'zwift', 'concept2', 'ifit', 'underarmour', 'apple-health', 'health-connect'] as const;
    const connectedRows = providers.rows.filter(r => !!r.connection);
    const needsPrimaryChoice = connectedRows.length >= 2;

    // When a 2nd provider connects and no active set yet, open picker.
    useEffect(() => {
        if (needsPrimaryChoice && !providers.activeId) setShowPrimaryPicker(true);
    }, [needsPrimaryChoice, providers.activeId]);

    const showWeek = health.isAuthorized && (syncing || syncedDays.length > 0);
    const peak = syncedDays.reduce((m, d) => Math.max(m, d.points), 0);
    const pointsSoFar = syncedDays.reduce((s, d) => s + Math.max(0, d.points), 0);
    const sessionsSoFar = syncedDays.reduce((s, d) => s + d.sessionCount, 0);

    const footer = mustConnect ? (
        <>
            <PrimaryButton
                ref={connectRef}
                label={health.requesting
                    ? t('health:actions.connecting')
                    : Platform.OS === 'ios' ? t('health:actions.connectAppleHealth') : t('health:actions.connectHealthConnect')}
                bonus={health.requesting ? undefined : t('health:bonus')}
                onPress={() => { if (nativeSource) { setAttemptedConnect(true); handleConnect(nativeSource); } }}
                disabled={health.requesting}
                testID="health-connect"
            />
            {attemptedConnect && !health.requesting && (
                <QuietLink
                    label={t('health:onboarding.skip')}
                    onPress={() => {
                        // Starts the HealthPrimeSheet cool-off so the Home
                        // re-ask doesn't pitch the same person twice in a day.
                        recordHealthOnboardingDeclined().catch(() => {});
                        logAsk('health', 'skipped');
                        router.push(NEXT_SCREEN);
                    }}
                    testID="health-skip"
                />
            )}
        </>
    ) : (
        <PrimaryButton
            ref={connectRef}
            label={syncing ? t('health:onboarding.syncing') : t('health:actions.continue')}
            onPress={handleContinue}
            disabled={syncing}
            testID="health-continue"
        />
    );

    return (
        <>
            <Tray footer={footer}>
                {showWeek ? (
                    <>
                        <Eyebrow tone="ok">{t('health:onboarding.eyebrowConnected', { source: nativeSource?.name ?? '' })}</Eyebrow>
                        <Headline i18nKey="health:onboarding.headlineWeek" />

                        {/* The week as a picture: a bar a day, then three numbers. */}
                        <View style={weekStyles.bars}>
                            {syncedDays.map(day => (
                                <DayBar
                                    key={day.date}
                                    day={day}
                                    peak={peak}
                                    onLanded={(node) => { if (day.points > 0) pendingEarns.current.push(earn(day.points, node).catch(() => {})); }}
                                />
                            ))}
                            {syncing && syncedDays.length === 0 && (
                                <Text style={weekStyles.reading}>{t('health:onboarding.sync.reading')}</Text>
                            )}
                        </View>
                        <View style={weekStyles.stats}>
                            <View style={weekStyles.stat}>
                                <Text style={weekStyles.statValue}>{syncResult?.totalSessions ?? sessionsSoFar}</Text>
                                <Text style={weekStyles.statLabel}>{t('health:onboarding.stats.sessions')}</Text>
                            </View>
                            <View style={[weekStyles.stat, weekStyles.statMid]}>
                                <Text style={weekStyles.statValue}>+{syncResult?.totalPoints ?? pointsSoFar}</Text>
                                <Text style={weekStyles.statLabel}>POWR</Text>
                            </View>
                            <View style={weekStyles.stat}>
                                <Text style={weekStyles.statValue}>{syncResult?.streakDays ?? 0}</Text>
                                <Text style={weekStyles.statLabel}>{t('health:onboarding.stats.streak')}</Text>
                            </View>
                        </View>

                        {/* Wearables: one optional row here, not a step of their own. */}
                        {syncComplete && (
                            hasWearable ? (
                                <View style={weekStyles.wearConnected}>
                                    <Ionicons name="checkmark-circle" size={16} color={GOLD} />
                                    <Text style={weekStyles.wearConnectedText}>{t('health:onboarding.wearable.connected', { name: wearableRow?.meta.name ?? '' })}</Text>
                                </View>
                            ) : (
                                <Pressable
                                    style={weekStyles.wear}
                                    onPress={() => router.push('/onboarding-wearables')}
                                    accessibilityRole="button"
                                    testID="health-wearables"
                                >
                                    <View style={weekStyles.wearTop}>
                                        <Text style={weekStyles.wearAsk}>{t('health:onboarding.wearable.ask')}</Text>
                                        <View style={weekStyles.wearBonus}><Text style={weekStyles.wearBonusText}>{t('health:bonus')}</Text></View>
                                    </View>
                                    <View style={weekStyles.wearLogos}>
                                        {WEARABLE_ROW.map(id => (
                                            <View key={id} style={weekStyles.wearLogo}><BrandIcon id={id} size={24} /></View>
                                        ))}
                                        <View style={[weekStyles.wearLogo, weekStyles.wearMore]}>
                                            <Text style={weekStyles.wearMoreText}>{t('health:onboarding.wearable.more')}</Text>
                                        </View>
                                    </View>
                                </Pressable>
                            )
                        )}
                    </>
                ) : (
                    <>
                        <Eyebrow>{t('health:onboarding.eyebrow')}</Eyebrow>
                        <Headline i18nKey="health:onboarding.headline" />
                        <Body>
                            {hasWearable
                                ? t('health:onboarding.subheadWithWearable')
                                : t('health:onboarding.subhead')}
                        </Body>
                        {nativeSource && (
                            <HealthDataScene
                                platform={nativeSource.id as 'apple-health' | 'health-connect'}
                                stepsToday={stepsToday}
                                connected={isNativeConnected(nativeSource)}
                            />
                        )}
                    </>
                )}
            </Tray>

            {/* Health Connect install prompt (Android only) */}
            <Modal
                visible={showHealthConnectInstall}
                animationType="fade"
                transparent
                onRequestClose={() => setShowHealthConnectInstall(false)}
            >
                <View style={skipModalStyles.overlay}>
                    <View style={[skipModalStyles.sheet, { paddingBottom: insets.bottom + 24 }]}>
                        <View style={skipModalStyles.handle} />
                        <View style={skipModalStyles.iconRow}>
                            <View style={skipModalStyles.iconWrap}>
                                <MaterialCommunityIcons name="download" size={24} color={GOLD} />
                            </View>
                        </View>
                        <Text style={skipModalStyles.title}>{t('health:installHealthConnect.title')}</Text>
                        <Text style={skipModalStyles.reassurance}>
                            {t('health:installHealthConnect.body')}
                        </Text>
                        <Pressable
                            style={({ pressed }) => [skipModalStyles.connectBtn, pressed && { opacity: 0.8 }]}
                            onPress={() => {
                                Linking.openURL('market://details?id=com.google.android.apps.healthdata')
                                    .catch(() => Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata'));
                                setShowHealthConnectInstall(false);
                            }}
                        >
                            <Text style={skipModalStyles.connectBtnText}>{t('health:installHealthConnect.openPlayStore')}</Text>
                        </Pressable>
                        <Pressable style={skipModalStyles.skipBtn} onPress={() => setShowHealthConnectInstall(false)}>
                            <Text style={skipModalStyles.skipBtnText}>{t('health:actions.notNow')}</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>

            {/* Primary source picker — shows when 2+ are connected */}
            <Modal
                visible={showPrimaryPicker}
                animationType="slide"
                transparent
                onRequestClose={() => setShowPrimaryPicker(false)}
            >
                <View style={skipModalStyles.overlay}>
                    <View style={[skipModalStyles.sheet, { paddingBottom: insets.bottom + 24 }]}>
                        <View style={skipModalStyles.handle} />
                        <Text style={skipModalStyles.title}>{t('health:onboarding.picker.title')}</Text>
                        <Text style={skipModalStyles.reassurance}>
                            {t('health:onboarding.picker.body')}
                        </Text>
                        <View style={{ gap: 8, marginVertical: 8 }}>
                            {[...connectedRows]
                                .sort((a, b) => PROVIDER_PRIORITY.indexOf(a.meta.id as any) - PROVIDER_PRIORITY.indexOf(b.meta.id as any))
                                .map(row => (
                                    <Pressable
                                        key={row.meta.id}
                                        style={({ pressed }) => [
                                            {
                                                padding: 14,
                                                borderRadius: 12,
                                                borderWidth: 1,
                                                borderColor: row.isActive ? GOLD : BORDER,
                                                backgroundColor: row.isActive ? 'rgba(232,210,0,0.08)' : 'rgba(255,255,255,0.04)',
                                            },
                                            pressed && { opacity: 0.7 },
                                        ]}
                                        onPress={async () => {
                                            await providers.setActive(row.meta.id);
                                        }}
                                    >
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                            <View style={[
                                                styles.sourceIcon,
                                                BRAND_LOGOS[row.meta.id] && styles.sourceIconWhite,
                                                { width: 32, height: 32, borderRadius: 16 },
                                            ]}>
                                                <BrandIcon id={row.meta.id} />
                                            </View>
                                            <Text style={{ color: '#F2F2F2', fontSize: 14, fontWeight: '500', flex: 1 }}>
                                                {row.meta.name}
                                            </Text>
                                            {row.isActive && (
                                                <Ionicons name="checkmark-circle" size={20} color={GOLD} />
                                            )}
                                        </View>
                                    </Pressable>
                                ))}
                        </View>
                        <Pressable
                            style={({ pressed }) => [skipModalStyles.connectBtn, pressed && { opacity: 0.8 }]}
                            onPress={() => setShowPrimaryPicker(false)}
                        >
                            <Text style={skipModalStyles.connectBtnText}>{t('health:actions.done')}</Text>
                        </Pressable>
                    </View>
                </View>
            </Modal>
        </>
    );
}

const weekStyles = StyleSheet.create({
    bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, height: BAR_MAX + 44, paddingTop: 6 },
    col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
    points: { color: GOLD, fontFamily: fontFamily.medium, fontSize: 10.5 },
    bar: { width: '100%', borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: 'rgba(232,210,0,0.28)', borderTopWidth: 2, borderTopColor: GOLD },
    barEmpty: { backgroundColor: 'rgba(255,255,255,0.08)', borderTopColor: 'rgba(255,255,255,0.18)' },
    letter: { color: 'rgba(255,255,255,0.35)', fontFamily: fontFamily.medium, fontSize: 10, letterSpacing: 1 },
    reading: { flex: 1, alignSelf: 'center', textAlign: 'center', color: 'rgba(255,255,255,0.4)', fontFamily: fontFamily.medium, fontSize: 10, letterSpacing: 2 },
    stats: { flexDirection: 'row', borderRadius: 16, borderWidth: 1, borderColor: BORDER, backgroundColor: '#121212', marginTop: 10, overflow: 'hidden' },
    stat: { flex: 1, alignItems: 'center', paddingVertical: 9 },
    statMid: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: BORDER },
    statValue: { color: GOLD, fontFamily: fontFamily.extraLight, fontWeight: '200', fontSize: 26, letterSpacing: -1, fontVariant: ['tabular-nums'] },
    statLabel: { color: 'rgba(255,255,255,0.32)', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 8.5, letterSpacing: 1.8, textTransform: 'uppercase' },
    wear: { marginTop: 12 },
    wearTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    wearAsk: { color: 'rgba(255,255,255,0.5)', fontFamily: fontFamily.light, fontSize: 13.5 },
    wearBonus: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 20, backgroundColor: 'rgba(232,210,0,0.10)', borderWidth: 1, borderColor: 'rgba(232,210,0,0.28)' },
    wearBonusText: { color: GOLD, fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 9.5, letterSpacing: 1.2 },
    wearLogos: { flexDirection: 'row', gap: 8 },
    wearLogo: { flex: 1, height: 46, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    wearMore: { backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.2)' },
    wearMoreText: { color: 'rgba(255,255,255,0.45)', fontFamily: fontFamily.medium, fontSize: 10, letterSpacing: 1 },
    wearConnected: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
    wearConnectedText: { color: 'rgba(255,255,255,0.6)', fontFamily: fontFamily.light, fontSize: 13.5 },
});

const styles = StyleSheet.create({
    sourceIcon: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.30)',
    },
    sourceIconWhite: {
        backgroundColor: '#FFFFFF',
        borderColor: 'rgba(255,255,255,0.2)',
    },
});

const skipModalStyles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'flex-end',
    },
    sheet: {
        backgroundColor: '#121212',
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingHorizontal: 24,
        paddingTop: 12,
        gap: 16,
    },
    handle: {
        width: 40,
        height: 4,
        backgroundColor: 'rgba(255,255,255,0.2)',
        borderRadius: 2,
        alignSelf: 'center',
        marginBottom: 8,
    },
    iconRow: {
        alignItems: 'center',
    },
    iconWrap: {
        width: 48,
        height: 48,
        borderRadius: 24,
        backgroundColor: 'rgba(232,210,0,0.08)',
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.2)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    title: {
        fontSize: 22,
        fontWeight: '200',
        color: '#F2F2F2',
        letterSpacing: -0.5,
        textAlign: 'center',
    },
    reassurance: {
        fontSize: 12,
        fontWeight: '300',
        color: 'rgba(255,255,255,0.3)',
        textAlign: 'center',
        lineHeight: 18,
    },
    connectBtn: {
        height: 48,
        borderRadius: 24,
        backgroundColor: GOLD,
        alignItems: 'center',
        justifyContent: 'center',
    },
    connectBtnText: {
        fontSize: 12,
        fontWeight: '700',
        letterSpacing: 1.5,
        color: '#0a0a0a',
    },
    skipBtn: {
        alignItems: 'center',
        paddingVertical: 8,
    },
    skipBtnText: {
        fontSize: 13,
        fontWeight: '300',
        color: 'rgba(255,255,255,0.3)',
    },
});
