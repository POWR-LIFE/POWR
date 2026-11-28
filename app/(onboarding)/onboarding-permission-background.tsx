import PermissionFixScreen from '@/components/PermissionFixScreen';
import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import PowrPushBanner from '@/components/onboarding/PowrPushBanner';
import SettingsSteps from '@/components/onboarding/SettingsSteps';
import { Body, Eyebrow, Headline, PrimaryButton, PromptHint, QuietLink, Tray } from '@/components/onboarding/Tray';
import { fontFamily } from '@/constants/tokens';
import {
    hasPromptedBatteryOptimization,
    markBatteryOptimizationPrompted,
} from '@/lib/batteryOptimization';
import {
    recordAlwaysDeferredToGym,
    recordAlwaysGranted,
    recordLocationOnboardingDeclined,
} from '@/lib/locationPrompt';
import { logAsk } from '@/lib/onboarding/asks';
import { nextRoute } from '@/lib/onboarding/flow';
import { useForegroundLocationAsk } from '@/lib/onboarding/useForegroundLocationAsk';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Linking, Platform, StyleSheet, Text, View } from 'react-native';

const GOLD = '#E8D200';

const NEXT_SCREEN = nextRoute('/onboarding-permission-background')!;

/**
 *  - `ask`  the choice, before the system prompt.
 *  - `fix`  iOS refused. Its prompt is shown once; from here only Settings
 *           can change it, so the step shows the three taps instead.
 *  - `on`   "Always" is granted.
 */
type Mode = 'checking' | 'ask' | 'fix' | 'on';

/**
 * Step 5 — Auto check-in: the ask for "Always" location.
 *
 * This is the step the rethink is about. Without Always a gym visit with the
 * app closed earns nothing, and members who left onboarding on Always were
 * three times as likely to still be active a month later. It used to be asked
 * about a minute in, before a gym was picked, on a page read for a median of
 * eleven seconds — and half of everyone left without it.
 *
 * So: it is asked after the gym is picked, by the gym's name; the choice is
 * drawn as the two answers the system is about to offer; and there is a third
 * way out — "ask me at the gym" — that saves iOS's one-time prompt for the
 * moment it means something, instead of pushing everyone into it now.
 *
 * Android is the same step in the same place. Its request opens the system's
 * own location list rather than a dialog, it can be re-asked, and the battery
 * exemption page still follows a grant.
 */
export default function OnboardingPermissionBackgroundScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const card = useOnboardingCard();
    const { patch, award } = card;
    const gymName = card.state.gymName;
    const isIOS = Platform.OS === 'ios';

    const [mode, setMode] = useState<Mode>('checking');
    const [requesting, setRequesting] = useState(false);
    // Android: back from the system list without choosing "all the time". The
    // escape link shows from then on.
    const [attempted, setAttempted] = useState(false);
    // The battery-exemption page, shown over this step once "Always" is granted.
    const [showBattery, setShowBattery] = useState(false);
    const buttonRef = useRef<View>(null);
    const grantedOnce = useRef(false);

    const goNext = useCallback(() => router.push(NEXT_SCREEN), [router]);

    // Android: ask the user to exempt POWR from battery optimization so arrival
    // detection keeps working when the app is fully closed. One-time, and shown
    // on a primed page rather than a system alert. Navigation continues either way.
    const continueViaBatteryPrompt = useCallback(async () => {
        if (Platform.OS === 'android' && !(await hasPromptedBatteryOptimization())) {
            await markBatteryOptimizationPrompted();
            setShowBattery(true);
            return;
        }
        goNext();
    }, [goNext]);

    /** "Always" is on — however it got there (the prompt, Settings, or already granted). */
    const onAlwaysGranted = useCallback((opts: { advance: boolean }) => {
        if (grantedOnce.current) return;
        grantedOnce.current = true;
        setMode('on');
        patch({ location: 'on', auto: 'on' });
        recordAlwaysGranted().catch(() => {});
        // +30, paid once. The coin flies from the button when the server confirms.
        award('location_always', buttonRef.current).catch(() => {});
        // Arm before moving on, so a member who finishes onboarding and
        // pockets the phone is actually covered rather than waiting for a
        // later refresh to notice. Dynamic import on purpose: GeofenceContext
        // pulls the whole geofence engine and a static import would drag all
        // of it into this component's tests.
        void import('@/context/GeofenceContext')
            .then(m => m.armAfterPermissionGrant())
            .catch(() => { /* the refresh path still covers it */ });
        if (opts.advance) {
            // A beat for the card to go live before the step changes.
            setTimeout(() => { continueViaBatteryPrompt(); }, 700);
        }
    }, [patch, award, continueViaBatteryPrompt]);

    useEffect(() => {
        let alive = true;
        (async () => {
            const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
            if (!alive) return;
            if (bg?.status === 'granted') {
                // Reinstall, resumed onboarding, or stepping back to this page:
                // show it as on, rather than bouncing them forward again.
                onAlwaysGranted({ advance: false });
                return;
            }
            // iOS has already shown its one prompt and been told no.
            if (isIOS && bg?.status === 'denied' && bg.canAskAgain === false) {
                const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
                if (!alive) return;
                if (fg?.status === 'granted') { setMode('fix'); patch({ auto: 'off' }); return; }
            }
            setMode('ask');
            logAsk('always', 'shown', { gym: !!gymName });
        })();
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Back from Settings with "Always" switched on.
    useEffect(() => {
        if (mode !== 'fix') return;
        const sub = AppState.addEventListener('change', async (next) => {
            if (next !== 'active') return;
            const { status } = await Location.getBackgroundPermissionsAsync();
            if (status === 'granted') {
                logAsk('always', 'answered', { answer: 'granted', via: 'settings' });
                onAlwaysGranted({ advance: true });
            }
        });
        return () => sub.remove();
    }, [mode, onAlwaysGranted]);

    const requestAlways = useCallback(async () => {
        setRequesting(true);
        logAsk('always', 'tapped');
        try {
            // iOS: the one-time "Change to Always Allow" prompt. Android 11+:
            // the app's location settings list.
            let granted = false;
            try {
                const { status } = await Location.requestBackgroundPermissionsAsync();
                granted = status === 'granted';
            } catch (e) {
                console.warn('Background permission request failed', e);
            }

            if (granted) {
                logAsk('always', 'answered', { answer: 'granted', via: 'prompt' });
                onAlwaysGranted({ advance: true });
                return;
            }

            logAsk('always', 'answered', { answer: 'refused' });
            patch({ auto: 'off' });
            if (isIOS) {
                // The prompt is spent. Show the way through Settings in place
                // of a text alert.
                setMode('fix');
            } else {
                // Android: came back from the settings list without picking
                // "Allow all the time" — stay; the button re-opens the list
                // and the escape link is visible now.
                setAttempted(true);
            }
        } finally {
            setRequesting(false);
        }
    }, [onAlwaysGranted, patch, isIOS]);

    // A member who searched for their gym by name has not been asked for
    // location at all yet — "Always" cannot be granted without it.
    const { ask: askForeground, requesting: requestingForeground } = useForegroundLocationAsk({
        onGranted: useCallback(() => {
            patch({ location: 'on' });
            award('location_permission', buttonRef.current).catch(() => {});
            requestAlways();
        }, [patch, award, requestAlways]),
        onRefused: useCallback(() => {
            patch({ location: 'off' });
            recordLocationOnboardingDeclined().catch(() => {});
            goNext();
        }, [patch, goNext]),
    });

    const handleTurnOn = async () => {
        if (requesting || requestingForeground) return;
        const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
        if (fg?.status === 'granted') requestAlways();
        else askForeground();
    };

    const handleLater = () => {
        // Their choice, not a refusal: the prompt is unspent and the at-the-gym
        // re-ask (LocationPrimeSheet) will use it.
        recordAlwaysDeferredToGym().catch(() => {});
        patch({ auto: 'later' });
        logAsk('always', 'deferred');
        goNext();
    };

    const handleSkip = () => {
        recordLocationOnboardingDeclined().catch(() => {});
        logAsk('always', 'skipped');
        goNext();
    };

    const busy = requesting || requestingForeground;
    const alwaysLabel = t(isIOS ? 'onboarding:auto.choice.alwaysIos' : 'onboarding:auto.choice.alwaysAndroid');
    const whileUsingLabel = t(isIOS ? 'onboarding:auto.choice.whileUsingIos' : 'onboarding:auto.choice.whileUsingAndroid');

    if (mode === 'checking') return <View style={styles.flex} />;

    // ── iOS said no: three taps, drawn out ─────────────────────────────────────
    if (mode === 'fix') {
        return (
            <>
                <Tray
                    footer={
                        <>
                            <PrimaryButton
                                ref={buttonRef}
                                label={t('permissions:cta.openSettings')}
                                onPress={() => { logAsk('always', 'tapped', { via: 'settings' }); Linking.openSettings(); }}
                                testID="auto-open-settings"
                            />
                            <QuietLink label={t('onboarding:auto.fix.remind')} onPress={handleSkip} testID="auto-remind" />
                        </>
                    }
                >
                    <Eyebrow>{t('onboarding:auto.fix.eyebrow')}</Eyebrow>
                    <Headline i18nKey="onboarding:auto.fix.headline" />
                    <Body>{t('onboarding:auto.fix.body')}</Body>
                    <SettingsSteps />
                </Tray>
            </>
        );
    }

    return (
        <>
            <Tray
                footer={
                    mode === 'on' ? (
                        <PrimaryButton ref={buttonRef} label={t('health:actions.continue')} onPress={() => { continueViaBatteryPrompt(); }} testID="auto-continue" />
                    ) : (
                        <>
                            {busy && isIOS && <PromptHint label={t('onboarding:auto.hint')} />}
                            <PrimaryButton
                                ref={buttonRef}
                                label={busy ? t('permissions:cta.requesting') : t('onboarding:auto.cta.turnOn')}
                                bonus={busy ? undefined : t('onboarding:auto.bonus')}
                                onPress={handleTurnOn}
                                disabled={busy}
                                testID="auto-turn-on"
                            />
                            {attempted ? (
                                <QuietLink label={t('permissions:background.skip')} onPress={handleSkip} testID="auto-skip" />
                            ) : (
                                <QuietLink label={t('onboarding:auto.cta.later')} onPress={handleLater} testID="auto-later" />
                            )}
                        </>
                    )
                }
            >
                <Eyebrow icon={<Ionicons name="location" size={11} color={GOLD} />}>
                    {gymName ?? t('onboarding:auto.eyebrowAny')}
                </Eyebrow>
                <Headline i18nKey="onboarding:auto.headline" />

                {/* What "Always" buys: the check-in arriving on a locked phone. */}
                <View style={styles.lock}>
                    <View style={styles.lockTop}>
                        <Ionicons name="lock-closed" size={11} color="rgba(255,255,255,0.35)" />
                        <Text style={styles.lockClock}>17:03</Text>
                    </View>
                    <PowrPushBanner
                        title={t('permissions:push.arrival.title')}
                        body={gymName ? t('onboarding:auto.push.atGym', { gym: gymName }) : t('permissions:push.arrival.body')}
                    />
                </View>

                {/* The two answers the system is about to offer, in its own words. */}
                <View style={styles.choices}>
                    <View style={[styles.choice, styles.choiceYes]}>
                        <View style={styles.choiceTop}>
                            <Text style={[styles.choiceLabel, { color: GOLD }]} numberOfLines={1}>{alwaysLabel}</Text>
                            <Ionicons name="checkmark-circle" size={15} color={GOLD} />
                        </View>
                        <Text style={styles.choiceText}>{t('onboarding:auto.choice.alwaysMeans')}</Text>
                    </View>
                    <View style={styles.choice}>
                        <View style={styles.choiceTop}>
                            <Text style={styles.choiceLabel} numberOfLines={1}>{whileUsingLabel}</Text>
                            <Ionicons name="close-circle" size={15} color="rgba(255,255,255,0.4)" />
                        </View>
                        <Text style={[styles.choiceText, { color: 'rgba(255,255,255,0.45)' }]}>{t('onboarding:auto.choice.whileUsingMeans')}</Text>
                    </View>
                </View>
            </Tray>

            {/* Allowed, skipped or backed out — every exit continues the journey. */}
            <PermissionFixScreen
                kind={showBattery ? 'battery' : null}
                onClose={() => {
                    setShowBattery(false);
                    goNext();
                }}
            />
        </>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1 },
    lock: {
        borderRadius: 18,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.09)',
        backgroundColor: '#121213',
        paddingHorizontal: 12,
        paddingTop: 10,
        paddingBottom: 12,
        gap: 8,
    },
    lockTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    lockClock: { color: '#F2F2F2', fontFamily: fontFamily.extraLight, fontWeight: '200', fontSize: 26, letterSpacing: 0.5 },
    choices: { flexDirection: 'row', gap: 8, marginTop: 10 },
    choice: {
        flex: 1,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        backgroundColor: 'rgba(40,40,40,0.6)',
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 5,
    },
    choiceYes: { borderColor: 'rgba(232,210,0,0.7)', backgroundColor: 'rgba(232,210,0,0.07)' },
    choiceTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    choiceLabel: { flex: 1, color: 'rgba(255,255,255,0.4)', fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 9.5, letterSpacing: 1.5, textTransform: 'uppercase' },
    choiceText: { color: '#F2F2F2', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 14, lineHeight: 18 },
});
