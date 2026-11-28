import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import PowrPushBanner from '@/components/onboarding/PowrPushBanner';
import { Body, Eyebrow, Headline, PrimaryButton, PromptHint, QuietLink, Tray } from '@/components/onboarding/Tray';
import { useNotifications } from '@/context/NotificationsContext';
import { setOnboardingOwnsBackfill } from '@/lib/api/onboardingSync';
import { recordOnboardingDeclined } from '@/lib/notificationPrompt';
import { logAsk } from '@/lib/onboarding/asks';
import { nextRoute } from '@/lib/onboarding/flow';
import * as Notifications from 'expo-notifications';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Linking, StyleSheet, View } from 'react-native';

const NEXT_SCREEN = nextRoute('/onboarding-notifications')!;

/**
 * Step 7 — Alerts. The same ask as before (39 of 56 finish with alerts
 * working), with less in front of it: one sample push instead of a drawing of
 * the system dialog, and a hint that shows beside the real one.
 */
export default function OnboardingNotificationsScreen() {
    // Past the health step — whichever way it ended, onboarding no longer owns
    // the history sync. Anyone connecting later gets the silent backfill.
    useEffect(() => { setOnboardingOwnsBackfill(false); }, []);

    const router = useRouter();
    const { t } = useTranslation();
    const { requestPermissions } = useNotifications();
    const card = useOnboardingCard();
    const { patch } = card;
    const gymName = card.state.gymName;
    const [requesting, setRequesting] = useState(false);
    const [checked, setChecked] = useState(false);
    // 'denied' = the OS dialog is burned (Android 13 two-strike, or toggled
    // off in settings) — the CTA has to deep-link to system settings instead.
    const [mode, setMode] = useState<'ask' | 'denied'>('ask');
    // The escape link stays hidden until an ask has actually failed — untouched
    // users see no way past this screen except the permission dialog.
    const [attempted, setAttempted] = useState(false);

    // Health-sync results ride through this screen to the finale.
    const params = useLocalSearchParams<{ streakDays?: string; totalSessions?: string; activeDays?: string }>();
    const nextParams = {
        ...(params.streakDays ? { streakDays: params.streakDays } : {}),
        ...(params.totalSessions ? { totalSessions: params.totalSessions } : {}),
        ...(params.activeDays ? { activeDays: params.activeDays } : {}),
    };

    const advance = (replace = false) => {
        const target = { pathname: NEXT_SCREEN, params: nextParams } as const;
        if (replace) router.replace(target);
        else router.push(target);
    };

    useEffect(() => {
        (async () => {
            // Already granted (reinstall, Android < 13) — register the token and
            // move on without showing an ask for something we already have.
            const perm = await Notifications.getPermissionsAsync();
            if (perm.status === 'granted') {
                requestPermissions().catch(() => {});
                patch({ alerts: 'on' });
                advance(true);
                return;
            }
            if (perm.status === 'denied' && perm.canAskAgain === false) {
                setMode('denied');
                patch({ alerts: 'off' });
            }
            setChecked(true);
            logAsk('alerts', 'shown');
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Denied mode sends the user to system settings; when they come back with
    // alerts on, register the token and move along.
    useEffect(() => {
        if (mode !== 'denied') return;
        const sub = AppState.addEventListener('change', async (next) => {
            if (next !== 'active') return;
            const perm = await Notifications.getPermissionsAsync();
            if (perm.status === 'granted') {
                requestPermissions().catch(() => {});
                patch({ alerts: 'on' });
                logAsk('alerts', 'answered', { answer: 'granted', via: 'settings' });
                advance(true);
            }
        });
        return () => sub.remove();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode]);

    const handleEnable = async () => {
        if (requesting) return;
        if (mode === 'denied') {
            // The real dialog can't fire — the AppState listener above advances
            // once the user returns from settings with alerts enabled.
            logAsk('alerts', 'tapped', { via: 'settings' });
            Linking.openSettings();
            return;
        }
        setRequesting(true);
        logAsk('alerts', 'tapped');
        try {
            // Fires the real OS dialog and, on grant, registers this device's
            // push token.
            const granted = await requestPermissions();
            if (granted) {
                logAsk('alerts', 'answered', { answer: 'granted', via: 'prompt' });
                patch({ alerts: 'on' });
                advance();
                return;
            }
            // A deny starts the re-ask cool-off (NotificationPrimeSheet picks
            // this up at the first value moment) and stays on the page — the
            // escape link is visible now, and if the dialog is burned the CTA
            // flips to OPEN SETTINGS.
            logAsk('alerts', 'answered', { answer: 'refused' });
            patch({ alerts: 'off' });
            recordOnboardingDeclined().catch(() => {});
            setAttempted(true);
            const perm = await Notifications.getPermissionsAsync();
            if (perm.status === 'denied' && perm.canAskAgain === false) {
                setMode('denied');
            }
        } catch (error) {
            console.warn('Error requesting notification permission:', error);
            setAttempted(true);
        } finally {
            setRequesting(false);
        }
    };

    const handleSkip = () => {
        recordOnboardingDeclined().catch(() => {});
        logAsk('alerts', 'skipped');
        advance();
    };

    if (!checked) return <View style={styles.flex} />;

    return (
        <Tray
            footer={
                <>
                    {requesting && <PromptHint label={t('onboarding:alerts.hint')} />}
                    <PrimaryButton
                        label={requesting
                            ? t('permissions:cta.requesting')
                            : mode === 'denied'
                                ? t('permissions:cta.openSettings')
                                : t('permissions:notifications.cta')}
                        onPress={handleEnable}
                        disabled={requesting}
                        testID="alerts-enable"
                    />
                    {(attempted || mode === 'denied') && (
                        <QuietLink label={t('permissions:notifications.skip')} onPress={handleSkip} testID="alerts-skip" />
                    )}
                </>
            }
        >
            <Eyebrow>{t('permissions:notifications.eyebrow')}</Eyebrow>
            <Headline i18nKey="permissions:notifications.headline" />
            <Body>{t('onboarding:alerts.body')}</Body>
            <PowrPushBanner
                title={t('permissions:push.session.title')}
                body={gymName ? t('onboarding:alerts.pushAtGym', { gym: gymName }) : t('permissions:push.session.body')}
            />
        </Tray>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1 },
});
