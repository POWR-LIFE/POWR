import { logAsk } from '@/lib/onboarding/asks';
import * as Location from 'expo-location';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Linking } from 'react-native';

/**
 * The foreground ("While Using") location ask, shared by the two steps that
 * can make it: the gym map, where it normally happens, and the Auto check-in
 * step, for a member who searched for their gym by name and was never asked.
 *
 * This is the wiring that used to live on its own page (onboarding-permission):
 * fire the real OS dialog, and on Android nudge once if they picked
 * "Approximate" — useless against 25 m gym geofences, so sessions would never
 * verify.
 */
export function useForegroundLocationAsk({
    onGranted,
    onRefused,
}: {
    onGranted: () => void;
    /** The dialog was answered "no". `canAskAgain` false = only Settings can change it now. */
    onRefused: (canAskAgain: boolean) => void;
}) {
    const { t } = useTranslation();
    const [requesting, setRequesting] = useState(false);
    const busy = useRef(false);

    const ask = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        setRequesting(true);
        logAsk('location', 'tapped');
        try {
            const res = await Location.requestForegroundPermissionsAsync();
            if (res.status !== 'granted') {
                logAsk('location', 'answered', { answer: 'refused', can_ask_again: res.canAskAgain !== false });
                onRefused(res.canAskAgain !== false);
                return;
            }
            logAsk('location', 'answered', { answer: res.android?.accuracy === 'coarse' ? 'approximate' : 'granted' });

            if (res.android?.accuracy === 'coarse') {
                Alert.alert(
                    t('permissions:location.preciseAlert.title'),
                    t('permissions:location.preciseAlert.body'),
                    [
                        {
                            text: t('permissions:location.preciseAlert.fix'),
                            onPress: async () => {
                                if (res.canAskAgain) {
                                    // Android re-shows the dialog with the
                                    // Precise/Approximate selector.
                                    await Location.requestForegroundPermissionsAsync().catch(() => {});
                                } else {
                                    Linking.openSettings();
                                }
                                onGranted();
                            },
                        },
                        { text: t('permissions:location.preciseAlert.later'), onPress: onGranted },
                    ],
                );
                return;
            }
            onGranted();
        } catch (error) {
            console.error('Error requesting location permission:', error);
            onRefused(true);
        } finally {
            busy.current = false;
            setRequesting(false);
        }
    }, [onGranted, onRefused, t]);

    return { ask, requesting };
}
