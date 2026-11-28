import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { AppState, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PermissionPrimeScene from '@/components/onboarding/PermissionPrimeScene';
import { useAuth } from '@/context/AuthContext';
import { useActiveGeofence } from '@/hooks/useActiveGeofence';
import { useGymRelevance } from '@/hooks/useGymRelevance';
import { isBackgroundHealthDismissedToday, readBackgroundHealth } from '@/lib/backgroundHealth';
import { reportLocationPermission } from '@/lib/locationPermission';
import { reportUserCountry } from '@/lib/country';
import {
    getLocationPromptState,
    hasReachedLocationValueMoment,
    isWhileUsingOnly,
    recordAtVenuePromptShown,
    recordLocationPromptDismissed,
    recordLocationPromptShown,
    shouldShowAtVenuePrompt,
    shouldShowLocationPrompt,
    recordAlwaysGranted,
} from '@/lib/locationPrompt';
import { logGeofenceRegionEvent } from '@/lib/gymVisits';
import { probeVenuePresence, type VenuePresence } from '@/lib/venuePresence';
import {
    getNotificationPromptState,
    shouldShowNotificationPrompt,
} from '@/lib/notificationPrompt';

const GOLD = '#E8D200';
const CARD_BG = '#141414';
const BORDER = '#222222';

/**
 * The primed background-location re-ask, shown on Home at the value moment: the
 * user has shown they mean it (a banked session, or a return on a later day)
 * but is on "While Using", so POWR can't check them in from their pocket — the
 * whole passive-earning loop is silently off. Mirrors NotificationPrimeSheet
 * (same chrome, pacing shape and settings-return dance); reuses the onboarding
 * background scene so it reads as one continuous story.
 *
 * Two modes:
 *  - 'ask'    — the OS "Always/Allow all the time" upgrade is still reachable;
 *               CTA fires requestBackgroundPermissionsAsync (Android 11+ opens
 *               the settings radio list the mock coaches; iOS shows the alert).
 *  - 'settings' — iOS with the upgrade already declined, so the request no
 *               longer prompts; CTA deep-links to Settings and the sheet closes
 *               when the user returns on "Always".
 */
export default function LocationPrimeSheet() {
    const insets = useSafeAreaInsets();
    const { t } = useTranslation();
    const { user } = useAuth();
    const gymRelevant = useGymRelevance();
    const { activeGeofence } = useActiveGeofence();

    const [mode, setMode] = useState<'hidden' | 'ask' | 'settings'>('hidden');
    // Set when the sheet fired because the user is standing in a partner venue
    // right now (lib/venuePresence.ts) — the copy names the venue and the
    // visit that is not counting, instead of the generic pocket pitch.
    const [venue, setVenue] = useState<VenuePresence | null>(null);
    const [busy, setBusy] = useState(false);
    const evaluating = useRef(false);
    const modeRef = useRef(mode);
    modeRef.current = mode;
    // Once-latch for finishGranted(). The Android settings-return grant
    // resolves the awaited request in handleEnable AND fires the AppState
    // listener within ~130 ms — modeRef is still 'ask' when the second path
    // fires because setMode('hidden') hasn't rendered yet. Both ran
    // armAfterPermissionGrant, whose two arms raced startGeofencingAsync
    // (field 2026-08-13: the second registration cancels the first's delivery
    // PendingIntent). Synchronous latch; re-opens when the sheet re-shows.
    const finished = useRef(false);

    const finishGranted = useCallback(() => {
        if (finished.current) return;
        finished.current = true;
        // A grant that just landed is the best moment to read the country:
        // it is the first fix we have ever been allowed to take.
        if (user?.id) {
            const userId = user.id;
            reportLocationPermission(userId)
                .then(fix => reportUserCountry(userId, fix))
                .catch(() => {});
        }
        // Arm NOW. Granting permission used to arm nothing until the next
        // partner refresh (app launch / foreground return / 5-min tick), so a
        // user who granted here and pocketed the phone reached the gym with no
        // regions registered — field-proven 2026-08-06.
        // Dynamic import on purpose: GeofenceContext pulls the whole geofence
        // engine (task-manager, background-fetch, location) and a static import
        // would drag all of it into this component's tests.
        void import('@/context/GeofenceContext')
            .then(m => m.armAfterPermissionGrant())
            .catch(() => { /* the refresh path still covers it */ });
        // Starts the week in which Home warns that iOS will ask again by
        // itself, and ends any "ask me at the gym" deferral.
        recordAlwaysGranted().catch(() => {});
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setMode('hidden');
    }, [user?.id]);

    const evaluate = useCallback(async () => {
        if (evaluating.current || modeRef.current !== 'hidden') return;
        evaluating.current = true;
        try {
            if (!user?.id) return;
            // A live gym session owns the screen — defer, another visit will come.
            if (activeGeofence) return;

            // Only the "While Using" silent-failure case is ours to fix.
            const whileUsing = await isWhileUsingOnly();
            if (whileUsing !== true) return;

            // On iOS the "Always" alert is one-shot: once declined it won't fire
            // again (canAskAgain false), so we must deep-link to Settings instead.
            // Android 11+ always routes the request through the settings page, so
            // 'ask' (which fires the request) is right there regardless.
            const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
            const iosBurned = Platform.OS === 'ios' && bg?.canAskAgain === false;

            // THE STRONG TRIGGER (2026-08-28): they opened the app INSIDE a
            // partner venue. On While Using the engine armed no fences, so this
            // very visit is earning nothing — evidence anchored to a consequence
            // they can see, not a calendar. It outranks every yield below (the
            // banner and the notification sheet ask on weaker grounds) and the
            // value-moment gate (being at the gym IS the value moment); only the
            // shared dismissal cap and a once-a-day latch hold it back. A user
            // who never sets foot in a venue never sees this branch — which is
            // the whole point for the walk/run-only base.
            const state = await getLocationPromptState();
            const now = Date.now();
            if (shouldShowAtVenuePrompt(state, now)) {
                const here = await probeVenuePresence();
                if (here) {
                    recordAtVenuePromptShown().catch(() => {});
                    logGeofenceRegionEvent(here.partnerId, 'venue_nudge', {
                        partner: here.partnerName, distance_m: here.distanceM, mode: iosBurned ? 'settings' : 'ask',
                    }).catch(() => {});
                    finished.current = false;
                    setVenue(here);
                    setMode(iosBurned ? 'settings' : 'ask');
                    return;
                }
            }

            // Yield to SetupHealthBanner. It asks for the SAME permission on
            // strictly better evidence — a headless sweep that was actually
            // refused, rather than this sheet's foreground read of a permission
            // the two contexts are known to disagree about. Two surfaces asking
            // for one grant is nagging, and the banner's fix screen is a Modal
            // like ours: on iOS presenting two at once means one silently never
            // appears. Same precedent as the NotificationPrimeSheet yield below.
            if (!(await isBackgroundHealthDismissedToday())
                && (await readBackgroundHealth())?.outcome === 'no_permission') return;

            if (!shouldShowLocationPrompt(state, now)) return;

            // The value moment: they banked a session, or they simply came back
            // on a later day. Not "banked a session" alone any more — a While
            // Using user can be sessionless precisely BECAUSE they're on While
            // Using: no passive check-in, so no session row, so the gate stays
            // shut and they're never asked to fix the thing breaking them.
            // (Production: 3 of the 7 While Using users had no session at all.)
            if (!(await hasReachedLocationValueMoment(user.id))) return;

            // Yield to NotificationPrimeSheet — it shares this mount and value
            // moment, and two stacked slide-up sheets is a bad first impression.
            // If notifications are also off and its pacing lets it show, it wins
            // this visit; we'll catch the user on the next one.
            const notifPerm = await Notifications.getPermissionsAsync().catch(() => null);
            if (notifPerm && notifPerm.status !== 'granted') {
                const notifState = await getNotificationPromptState();
                if (shouldShowNotificationPrompt(notifState, Date.now())) return;
            }

            recordLocationPromptShown().catch(() => {});
            finished.current = false;
            setVenue(null);
            setMode(iosBurned ? 'settings' : 'ask');
        } finally {
            evaluating.current = false;
        }
    }, [user?.id, activeGeofence]);

    useEffect(() => {
        evaluate();
    }, [evaluate]);

    // The request (Android) or the deep-link (iOS settings mode) both send the
    // user out; when they return on "Always", close and re-report the snapshot.
    // While hidden, a foreground return is also the moment someone walks into
    // a venue and opens the app — re-evaluate so the at-venue trigger can fire
    // on that open, not the next cold start.
    useEffect(() => {
        const sub = AppState.addEventListener('change', async (next) => {
            if (next !== 'active') return;
            if (modeRef.current === 'hidden') { evaluate(); return; }
            const upgraded = await isWhileUsingOnly();
            // isWhileUsingOnly returns false only when background is now granted.
            if (upgraded === false) finishGranted();
        });
        return () => sub.remove();
    }, [finishGranted, evaluate]);

    const dismiss = () => {
        recordLocationPromptDismissed().catch(() => {});
        setMode('hidden');
    };

    const handleEnable = async () => {
        if (busy) return;
        setBusy(true);
        try {
            if (mode === 'settings') {
                // Sheet stays open — the AppState listener closes it on success.
                Linking.openSettings();
                return;
            }
            // Android 11+ opens the app's location settings page (the radio list
            // the mock coaches); iOS shows the "Always" alert. Either way, the
            // AppState listener catches a successful upgrade on return; here we
            // just handle the synchronous grant and a flat decline.
            let granted = false;
            try {
                const { status } = await Location.requestBackgroundPermissionsAsync();
                granted = status === 'granted';
            } catch {
                // Native request failed — leave the sheet; they can try later.
            }
            if (granted) {
                finishGranted();
            } else if (Platform.OS === 'ios') {
                // They saw the alert and didn't upgrade — offer Settings rather
                // than dead-end, matching the onboarding background page.
                setMode('settings');
            } else {
                // Android sent them to settings; the listener will catch a grant.
                // If they came back unchanged it's an answer — count it and close.
                const still = await isWhileUsingOnly();
                if (still === true) dismiss();
            }
        } finally {
            setBusy(false);
        }
    };

    if (mode === 'hidden') return null;

    const alwaysLabel = Platform.OS === 'ios' ? t('permissions:background.alwaysIos') : t('permissions:background.alwaysAndroid');

    return (
        <Modal visible transparent animationType="slide" onRequestClose={dismiss}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} />
                <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
                    <View style={styles.handle} />

                    <Text style={styles.eyebrow}>
                        {venue
                            ? t('nudges:locationPrime.eyebrowVenue', { venue: venue.partnerName.toUpperCase() })
                            : t('nudges:locationPrime.eyebrow')}
                    </Text>
                    {venue ? (
                        <Text style={styles.headline}>
                            <Trans i18nKey="nudges:locationPrime.headlineVenue" components={{ gold: <Text style={styles.headlineGold} /> }} />
                        </Text>
                    ) : (
                        <Text style={styles.headline}>
                            <Trans i18nKey="nudges:locationPrime.headline" components={{ gold: <Text style={styles.headlineGold} /> }} />
                        </Text>
                    )}
                    <Text style={styles.body}>
                        {venue
                            ? mode === 'ask'
                                ? t('nudges:locationPrime.body.venueAsk', { venue: venue.partnerName, always: alwaysLabel })
                                : t('nudges:locationPrime.body.venueSettings', { venue: venue.partnerName, always: alwaysLabel })
                            : mode === 'ask'
                                ? gymRelevant
                                    ? t('nudges:locationPrime.body.askGym', { always: alwaysLabel })
                                    : t('nudges:locationPrime.body.askVenue', { always: alwaysLabel })
                                : t('nudges:locationPrime.body.settings', { always: alwaysLabel })}
                    </Text>

                    {mode === 'ask' ? (
                        <View style={styles.mock}>
                            <PermissionPrimeScene kind="location-background" />
                        </View>
                    ) : (
                        <Text style={styles.settingsPath}>
                            {t('nudges:locationPrime.path')}
                        </Text>
                    )}

                    <Pressable
                        style={[styles.primaryButton, busy && { opacity: 0.7 }]}
                        onPress={handleEnable}
                        disabled={busy}
                    >
                        <Text style={styles.primaryLabel}>
                            {busy
                                ? t('permissions:cta.requesting')
                                : mode === 'ask'
                                  ? Platform.OS === 'ios'
                                      ? t('permissions:background.cta.allowIos')
                                      : t('permissions:background.cta.allowAndroid')
                                  : t('permissions:cta.openSettings')}
                        </Text>
                    </Pressable>

                    <Pressable style={styles.skipButton} onPress={dismiss}>
                        <Text style={styles.skipLabel}>{t('permissions:fix.notNow')}</Text>
                    </Pressable>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'flex-end',
    },
    sheet: {
        backgroundColor: CARD_BG,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        borderWidth: 1,
        borderBottomWidth: 0,
        borderColor: BORDER,
        paddingHorizontal: 24,
        paddingTop: 12,
        alignItems: 'center',
    },
    handle: {
        width: 40,
        height: 4,
        borderRadius: 2,
        backgroundColor: 'rgba(255,255,255,0.15)',
        marginBottom: 22,
    },
    eyebrow: {
        color: 'rgba(255,255,255,0.22)',
        fontSize: 10,
        fontWeight: '500',
        letterSpacing: 2.5,
        textTransform: 'uppercase',
        marginBottom: 12,
    },
    headline: {
        color: '#F2F2F2',
        fontSize: 32,
        fontWeight: '200',
        letterSpacing: -0.8,
        lineHeight: 38,
        textAlign: 'center',
        marginBottom: 12,
    },
    headlineGold: {
        color: GOLD,
        fontWeight: '700',
    },
    body: {
        color: 'rgba(255,255,255,0.4)',
        fontSize: 13.5,
        fontWeight: '300',
        lineHeight: 21,
        textAlign: 'center',
        marginBottom: 20,
    },
    mock: {
        alignSelf: 'stretch',
        marginBottom: 22,
    },
    settingsPath: {
        color: 'rgba(255,255,255,0.55)',
        fontSize: 13,
        fontWeight: '500',
        letterSpacing: 0.3,
        marginBottom: 22,
    },
    primaryButton: {
        alignSelf: 'stretch',
        height: 52,
        borderRadius: 26,
        backgroundColor: GOLD,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 8,
    },
    primaryLabel: {
        color: '#0a0a0a',
        fontSize: 12,
        fontWeight: '700',
        letterSpacing: 1.5,
    },
    skipButton: {
        alignItems: 'center',
        paddingVertical: 12,
    },
    skipLabel: {
        color: 'rgba(255,255,255,0.28)',
        fontSize: 13,
        fontWeight: '300',
        letterSpacing: 0.3,
    },
});
