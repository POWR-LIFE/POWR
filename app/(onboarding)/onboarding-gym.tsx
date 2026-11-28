import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { Body, Eyebrow, Headline, PrimaryButton, QuietLink, Tray } from '@/components/onboarding/Tray';
import { fontFamily } from '@/constants/tokens';
import { fetchNearbyGyms, searchPartners, type Partner } from '@/context/GeofenceContext';
import { countGymsOnMap, createGymRequest } from '@/lib/api/gyms';
import { setPreferredGym } from '@/lib/api/user';
import { getFormatLocale } from '@/lib/i18n';
import { recordLocationOnboardingDeclined } from '@/lib/locationPrompt';
import { MAP_PROVIDER } from '@/lib/mapProvider';
import { logAsk } from '@/lib/onboarding/asks';
import { routeAfterGym } from '@/lib/onboarding/flow';
import { displayedGyms, gymMarkerSetKey, gymMarkers, hasGymCoords, toggleSelection } from '@/lib/onboarding/gym';
import { useForegroundLocationAsk } from '@/lib/onboarding/useForegroundLocationAsk';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    AppState,
    Linking,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import Svg, { Circle, Line, Rect } from 'react-native-svg';

const GOLD = '#E8D200';
const CARD_BG = 'rgba(40,40,40,0.85)';
const BORDER = 'rgba(255,255,255,0.08)';
const DIM = 'rgba(255,255,255,0.4)';

// Only used until a location fix arrives. The map is not shown at all without
// location (it used to open on central London for every member, wherever they
// were) — this is just where the camera rests for the moment before the fix.
const INITIAL_REGION = {
    latitude: 51.5074,
    longitude: -0.1278,
    latitudeDelta: 0.08,
    longitudeDelta: 0.08,
};

const DARK_MAP_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#1c1c1e' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#686868' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#161616' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#282828' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#313131' }] },
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#585858' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#131314' }] },
    { featureType: 'poi', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', stylers: [{ visibility: 'off' }] },
    { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#272727' }] },
];

// Map pin showing the gym's logo (first-letter fallback), mirroring discover's
// PartnerPin. tracksViewChanges stays on until the logo image paints so the
// marker snapshot includes it (otherwise Android renders an empty pin).
function GymPin({ gym, isSelected, onPress }: { gym: Partner; isSelected: boolean; onPress: () => void }) {
    const [imageReady, setImageReady] = useState(!gym.logoUrl);
    const bg = gym.logoBg === 'white' ? '#FFFFFF' : gym.logoBg === 'black' ? '#000000' : '#1a1a1c';
    return (
        <Marker
            coordinate={{ latitude: gym.lat, longitude: gym.lng }}
            onPress={onPress}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={!imageReady || isSelected}
        >
            <View style={[styles.pin, { backgroundColor: bg }, isSelected && styles.pinSelected]}>
                {gym.logoUrl ? (
                    <Image
                        source={{ uri: gym.logoUrl }}
                        style={styles.pinLogoImg}
                        contentFit="contain"
                        onLoad={() => setImageReady(true)}
                        onError={() => setImageReady(true)}
                    />
                ) : (
                    <Text style={[styles.pinLogoText, gym.logoBg === 'white' && { color: '#1a1a1a' }]} numberOfLines={1}>
                        {(gym.name?.trim()[0] ?? '?').toUpperCase()}
                    </Text>
                )}
            </View>
        </Marker>
    );
}

/** The map before location: streets you cannot read yet, pins that are only question marks. */
function LockedMap() {
    return (
        <View style={styles.locked} accessible={false}>
            <Svg width="100%" height="100%" viewBox="0 0 342 190" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
                <Rect x={18} y={16} width={62} height={40} rx={6} fill="#00CC66" fillOpacity={0.05} />
                {[22, 58, 96, 131, 166].map((y, i) => (
                    <Line key={`h${i}`} x1={-10} y1={y} x2={352} y2={y + (i % 2 ? 14 : -18)} stroke="#fff" strokeOpacity={0.06} strokeWidth={i === 2 ? 4 : 1.4} />
                ))}
                {[40, 104, 171, 236, 300].map((x, i) => (
                    <Line key={`v${i}`} x1={x} y1={-10} x2={x + (i % 2 ? 26 : -22)} y2={200} stroke="#fff" strokeOpacity={0.055} strokeWidth={i === 3 ? 3.5 : 1.4} />
                ))}
                <Circle cx={171} cy={95} r={46} fill={GOLD} fillOpacity={0.05} stroke={GOLD} strokeOpacity={0.5} strokeWidth={1.4} />
                <Circle cx={171} cy={95} r={70} fill="none" stroke={GOLD} strokeOpacity={0.18} />
            </Svg>
            {[[0.16, 0.24], [0.84, 0.2], [0.12, 0.78], [0.74, 0.84], [0.9, 0.56], [0.32, 0.9]].map(([x, y], i) => (
                <View key={i} style={[styles.ghostPin, { left: `${x * 100}%`, top: `${y * 100}%` }]}>
                    <Text style={styles.ghostPinText}>?</Text>
                </View>
            ))}
            <View style={styles.lockedCentre}>
                <Ionicons name="navigate" size={30} color={GOLD} />
            </View>
        </View>
    );
}

/** Where location stands for this step. */
type LocationState = 'checking' | 'ask' | 'granted' | 'refused';

/**
 * Step 4 — Your gym. Location is asked on the map it unlocks.
 *
 * It used to be asked on a page of its own, about a minute in, and the member
 * first saw a map four screens later. Here the payoff is immediate: say yes
 * and the gyms around them drop onto the map. Two screens became one, and
 * about sixty words became about fifteen.
 *
 * Nobody is forced through the prompt: "search by name instead" keeps the map
 * step useful without it, and the Auto check-in step that follows can still
 * ask. A member who did not pick Gym still sees the map and can carry on
 * without choosing one.
 */
export default function OnboardingGymScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const card = useOnboardingCard();
    const { patch, award, flyTo } = card;
    const mapRef = useRef<MapView>(null);
    const askRef = useRef<View>(null);

    const [location, setLocation] = useState<LocationState>('checking');
    /** They chose to search by name while the prompt was still available. */
    const [byName, setByName] = useState(false);
    const canAskAgain = useRef(true);
    const [gymCount, setGymCount] = useState<number | null>(null);

    const [nearby, setNearby] = useState<Partner[]>([]);
    const [loadingNearby, setLoadingNearby] = useState(false);
    const [search, setSearch] = useState('');
    const [searchResults, setSearchResults] = useState<Partner[] | null>(null); // null = show nearby
    const [searchLoading, setSearchLoading] = useState(false);
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const [requestOpen, setRequestOpen] = useState(false);
    const [reqName, setReqName] = useState('');
    const [reqLocation, setReqLocation] = useState('');
    const [reqSubmitting, setReqSubmitting] = useState(false);
    const [reqSent, setReqSent] = useState(false);

    const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Monotonic id of the latest search; a response carrying an older id is
    // stale and dropped. The debounce only cancels the TIMER — an in-flight
    // fetch still lands, and out of order it would flip the marker set once
    // more than the user typed.
    const searchSeq = useRef(0);
    const rowRefs = useRef(new Map<string, View | null>());

    // ── "Near you" via a one-shot location fix (no native geofence stack) ──────
    const loadNearby = useCallback(async () => {
        setLoadingNearby(true);
        try {
            const fix =
                (await Location.getLastKnownPositionAsync()) ??
                (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
            if (!fix) return;
            const { latitude, longitude } = fix.coords;
            mapRef.current?.animateToRegion(
                { latitude, longitude, latitudeDelta: 0.06, longitudeDelta: 0.06 },
                600,
            );
            setNearby(await fetchNearbyGyms(latitude, longitude, 20));
        } catch (e) {
            console.warn('[OnboardingGym] nearby load failed', e);
        } finally {
            setLoadingNearby(false);
        }
    }, []);

    // Location granted: pay the bonus (idempotent server-side; the coin flies
    // from the button when it is new), light the card's map, load the gyms.
    const onLocationGranted = useCallback(() => {
        setLocation('granted');
        patch({ location: 'on' });
        award('location_permission', askRef.current).catch(() => {});
        loadNearby();
    }, [patch, award, loadNearby]);

    const onLocationRefused = useCallback((askable: boolean) => {
        canAskAgain.current = askable;
        setLocation('refused');
        patch({ location: 'off' });
    }, [patch]);

    const { ask: askLocation, requesting } = useForegroundLocationAsk({
        onGranted: onLocationGranted,
        onRefused: onLocationRefused,
    });

    useEffect(() => {
        let alive = true;
        (async () => {
            const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
            if (!alive) return;
            if (fg?.status === 'granted') {
                // Reinstall, resumed onboarding, or granted elsewhere.
                onLocationGranted();
                return;
            }
            if (fg?.status === 'denied' && fg.canAskAgain === false) {
                canAskAgain.current = false;
                setLocation('refused');
                patch({ location: 'off' });
                return;
            }
            setLocation('ask');
            logAsk('location', 'shown');
        })();
        countGymsOnMap().then(n => { if (alive) setGymCount(n); });
        return () => {
            alive = false;
            if (searchDebounce.current) clearTimeout(searchDebounce.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Refused: the only way back is Settings. When they return with location
    // on, carry on as if they had said yes.
    useEffect(() => {
        if (location !== 'refused') return;
        const sub = AppState.addEventListener('change', async (next) => {
            if (next !== 'active') return;
            const { status } = await Location.getForegroundPermissionsAsync();
            if (status === 'granted') onLocationGranted();
        });
        return () => sub.remove();
    }, [location, onLocationGranted]);

    // ── Debounced whole-DB search ───────────────────────────────────────────────
    function onChangeSearch(text: string) {
        setSearch(text);
        if (searchDebounce.current) clearTimeout(searchDebounce.current);
        const q = text.trim();
        const seq = ++searchSeq.current;
        if (!q) { setSearchResults(null); setSearchLoading(false); return; }
        setSearchLoading(true);
        searchDebounce.current = setTimeout(async () => {
            try {
                const results = await searchPartners(q);
                if (seq !== searchSeq.current) return; // superseded while in flight
                setSearchResults(results);
            } catch (e) {
                console.warn('[OnboardingGym] search failed', e);
                if (seq !== searchSeq.current) return;
                setSearchResults([]);
            } finally {
                if (seq === searchSeq.current) setSearchLoading(false);
            }
        }, 350);
    }

    // ── Select / deselect home gym (persists immediately) ───────────────────────
    async function selectGym(gym: Partner) {
        const next = toggleSelection(selectedId, gym.dbId);
        setSelectedId(next);
        if (next && hasGymCoords(gym)) {
            mapRef.current?.animateToRegion(
                { latitude: gym.lat, longitude: gym.lng, latitudeDelta: 0.02, longitudeDelta: 0.02 },
                500,
            );
        }
        if (next) {
            // The pin flies from the row to the card's map, then drops in.
            flyTo(rowRefs.current.get(gym.id), 'pin', () => <Ionicons name="location" size={18} color={GOLD} />)
                .finally(() => patch({ gymName: gym.name }));
        } else {
            patch({ gymName: null });
        }
        await setPreferredGym(next); // fire; UI is optimistic
    }

    async function submitRequest() {
        const name = reqName.trim();
        if (!name) return;
        setReqSubmitting(true);
        const { error } = await createGymRequest({ name, locationText: reqLocation });
        setReqSubmitting(false);
        if (error) return;
        setReqSent(true);
        setTimeout(() => {
            setRequestOpen(false);
            setReqSent(false);
            setReqName('');
            setReqLocation('');
        }, 1400);
    }

    function openRequest() {
        setReqName(search.trim());
        setReqLocation('');
        setReqSent(false);
        setRequestOpen(true);
    }

    async function goOn() {
        const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
        const granted = fg?.status === 'granted';
        const askable = granted || (fg ? fg.canAskAgain !== false : canAskAgain.current);
        if (!granted && location === 'refused') {
            // Said no on the map. Start the cool-off that keeps Discover from
            // asking the same person again in the same sitting.
            recordLocationOnboardingDeclined().catch(() => {});
            logAsk('location', 'skipped');
        }
        router.push(routeAfterGym({ granted, canAskAgain: askable }));
    }

    const showAsk = location === 'ask' && !byName;
    const showMap = location === 'granted';
    const list = displayedGyms(searchResults, nearby);
    const markers = gymMarkers(list);
    // Remount the whole pin set when its membership changes rather than mutate
    // a live map — see gymMarkerSetKey for the iOS attach/crash history.
    const markerSetKey = gymMarkerSetKey(markers);
    const emptyLabel =
        searchResults !== null
            ? t('onboarding:gym.empty.noMatch')
            : !showMap
                ? t('onboarding:gym.empty.searchPrompt')
                : loadingNearby
                    ? null
                    : t('onboarding:gym.empty.noneNearby');

    const countLabel = gymCount != null
        ? t('onboarding:gym.eyebrowCount', { count: gymCount, formatted: gymCount.toLocaleString(getFormatLocale()) })
        : t('onboarding:gym.eyebrow');

    // ── Before the prompt: the locked map, one line, one button ────────────────
    if (location === 'checking') {
        return <View style={styles.checking}><ActivityIndicator color={DIM} /></View>;
    }
    if (showAsk) {
        return (
            <Tray
                scroll={false}
                footer={
                    <>
                        <PrimaryButton
                            ref={askRef}
                            label={requesting ? t('permissions:cta.requesting') : t('onboarding:gym.cta.useLocation')}
                            bonus={requesting ? undefined : t('permissions:location.bonus')}
                            onPress={askLocation}
                            disabled={requesting}
                            testID="gym-use-location"
                        />
                        <QuietLink label={t('onboarding:gym.cta.searchInstead')} onPress={() => setByName(true)} />
                    </>
                }
            >
                <Eyebrow>{countLabel}</Eyebrow>
                <Headline i18nKey="onboarding:gym.headlineFind" />
                <LockedMap />
            </Tray>
        );
    }

    // ── The map (location on) or the search (by name) ──────────────────────────
    return (
        <Tray
            scroll={false}
            footer={
                <>
                    <PrimaryButton
                        label={t('onboarding:gym.cta.mine')}
                        onPress={goOn}
                        disabled={!selectedId}
                        testID="gym-continue"
                    />
                    <QuietLink label={t('onboarding:gym.cta.without')} onPress={goOn} testID="gym-skip" />
                </>
            }
        >
            <Eyebrow>
                {showMap && nearby.length > 0 ? t('onboarding:gym.eyebrowNear', { count: nearby.length }) : t('onboarding:gym.eyebrow')}
            </Eyebrow>
            <Headline i18nKey="onboarding:gym.headlineFind" />

            {showMap ? (
                <View style={styles.mapWrap}>
                    <MapView
                        ref={mapRef}
                        style={StyleSheet.absoluteFill}
                        provider={MAP_PROVIDER}
                        customMapStyle={DARK_MAP_STYLE}
                        initialRegion={INITIAL_REGION}
                        showsUserLocation
                        showsMyLocationButton={false}
                        toolbarEnabled={false}
                    >
                        {markers.map(gym => (
                            <GymPin
                                key={`${markerSetKey}-${gym.id}`}
                                gym={gym}
                                isSelected={gym.dbId === selectedId}
                                onPress={() => selectGym(gym)}
                            />
                        ))}
                    </MapView>
                </View>
            ) : (
                <Body>
                    {location === 'refused'
                        ? t('onboarding:gym.locationOff')
                        : t('onboarding:gym.byName')}
                </Body>
            )}

            {/* Search */}
            <View style={styles.searchRow}>
                <Ionicons name="search" size={16} color={DIM} />
                <TextInput
                    style={styles.searchInput}
                    value={search}
                    onChangeText={onChangeSearch}
                    placeholder={t('onboarding:gym.searchPlaceholder')}
                    placeholderTextColor="rgba(255,255,255,0.3)"
                    autoCapitalize="words"
                    autoCorrect={false}
                    returnKeyType="search"
                />
                {searchLoading && <ActivityIndicator size="small" color={DIM} />}
                {!searchLoading && search.length > 0 && (
                    <Pressable onPress={() => onChangeSearch('')} hitSlop={10}>
                        <Ionicons name="close-circle" size={18} color={DIM} />
                    </Pressable>
                )}
            </View>

            {/* List */}
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {loadingNearby && searchResults === null ? (
                    <View style={styles.emptyBox}><ActivityIndicator color={DIM} /></View>
                ) : list.length === 0 ? (
                    emptyLabel ? <View style={styles.emptyBox}><Text style={styles.emptyText}>{emptyLabel}</Text></View> : null
                ) : (
                    list.map(gym => {
                        const isSel = gym.dbId === selectedId;
                        return (
                            <Pressable
                                key={gym.id}
                                ref={node => { rowRefs.current.set(gym.id, node as unknown as View | null); }}
                                collapsable={false}
                                style={[styles.gymRow, isSel && styles.gymRowSel]}
                                onPress={() => selectGym(gym)}
                            >
                                <View
                                    style={[
                                        styles.gymLogo,
                                        { backgroundColor: gym.logoBg === 'white' ? '#FFFFFF' : gym.logoBg === 'black' ? '#000000' : 'rgba(255,255,255,0.06)' },
                                    ]}
                                >
                                    {gym.logoUrl ? (
                                        <Image source={{ uri: gym.logoUrl }} style={styles.gymLogoImg} contentFit="contain" />
                                    ) : (
                                        <Text style={[styles.gymLogoText, gym.logoBg === 'white' && { color: '#1a1a1a' }]}>
                                            {(gym.name?.trim()[0] ?? '?').toUpperCase()}
                                        </Text>
                                    )}
                                </View>
                                <View style={styles.gymMeta}>
                                    <Text style={styles.gymName} numberOfLines={1}>{gym.name}</Text>
                                    {!!gym.address && <Text style={styles.gymAddr} numberOfLines={1}>{gym.address}</Text>}
                                </View>
                                <Ionicons
                                    name={isSel ? 'checkmark-circle' : 'ellipse-outline'}
                                    size={22}
                                    color={isSel ? GOLD : 'rgba(255,255,255,0.2)'}
                                />
                            </Pressable>
                        );
                    })
                )}

                {/* Request a gym */}
                <Pressable style={styles.requestRow} onPress={openRequest}>
                    <Ionicons name="add-circle-outline" size={18} color={DIM} />
                    <Text style={styles.requestText}>
                        <Trans i18nKey="onboarding:gym.request.prompt" components={{ cta: <Text style={styles.requestLink} /> }} />
                    </Text>
                </Pressable>

                {/* The way back to the map for someone who has not answered, or refused */}
                {!showMap && (
                    location === 'refused' && !canAskAgain.current ? (
                        <Pressable style={styles.requestRow} onPress={() => Linking.openSettings()}>
                            <Ionicons name="navigate-outline" size={18} color={DIM} />
                            <Text style={[styles.requestText, styles.requestLink]}>{t('onboarding:gym.cta.openSettings')}</Text>
                        </Pressable>
                    ) : (
                        <Pressable
                            ref={askRef}
                            collapsable={false}
                            style={styles.requestRow}
                            onPress={askLocation}
                            disabled={requesting}
                        >
                            <Ionicons name="navigate-outline" size={18} color={DIM} />
                            <Text style={[styles.requestText, styles.requestLink]}>{t('onboarding:gym.cta.useLocationInstead')}</Text>
                        </Pressable>
                    )
                )}
            </ScrollView>

            {/* Request modal */}
            <Modal visible={requestOpen} transparent animationType="fade" onRequestClose={() => setRequestOpen(false)}>
                <Pressable style={styles.modalScrim} onPress={() => !reqSubmitting && setRequestOpen(false)}>
                    <Pressable style={styles.modalCard} onPress={() => {}}>
                        {reqSent ? (
                            <View style={styles.sentBox}>
                                <Ionicons name="checkmark-circle" size={42} color={GOLD} />
                                <Text style={styles.sentTitle}>{t('onboarding:gym.request.sentTitle')}</Text>
                                <Text style={styles.sentBody}>{t('onboarding:gym.request.sentBody')}</Text>
                            </View>
                        ) : (
                            <>
                                <Text style={styles.modalTitle}>{t('onboarding:gym.request.title')}</Text>
                                <Text style={styles.modalSub}>{t('onboarding:gym.request.sub')}</Text>
                                <TextInput
                                    style={styles.modalInput}
                                    value={reqName}
                                    onChangeText={setReqName}
                                    placeholder={t('onboarding:gym.request.namePlaceholder')}
                                    placeholderTextColor="rgba(255,255,255,0.3)"
                                    autoCapitalize="words"
                                />
                                <TextInput
                                    style={styles.modalInput}
                                    value={reqLocation}
                                    onChangeText={setReqLocation}
                                    placeholder={t('onboarding:gym.request.locationPlaceholder')}
                                    placeholderTextColor="rgba(255,255,255,0.3)"
                                    autoCapitalize="words"
                                />
                                <Pressable
                                    style={[styles.modalSubmit, (!reqName.trim() || reqSubmitting) && styles.modalSubmitDisabled]}
                                    onPress={submitRequest}
                                    disabled={!reqName.trim() || reqSubmitting}
                                >
                                    {reqSubmitting
                                        ? <ActivityIndicator color="#0a0a0a" size="small" />
                                        : <Text style={styles.modalSubmitLabel}>{t('onboarding:gym.request.submit')}</Text>}
                                </Pressable>
                                <Pressable onPress={() => setRequestOpen(false)} hitSlop={8}>
                                    <Text style={styles.modalCancel}>{t('common:actions.cancel')}</Text>
                                </Pressable>
                            </>
                        )}
                    </Pressable>
                </Pressable>
            </Modal>
        </Tray>
    );
}

const styles = StyleSheet.create({
    checking: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    locked: {
        flex: 1,
        minHeight: 150,
        maxHeight: 230,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: BORDER,
        backgroundColor: '#131315',
        overflow: 'hidden',
        opacity: 0.9,
    },
    ghostPin: {
        position: 'absolute',
        width: 26, height: 26, marginLeft: -13, marginTop: -13, borderRadius: 13,
        borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.18)', backgroundColor: 'rgba(26,26,28,0.85)',
        alignItems: 'center', justifyContent: 'center',
    },
    ghostPinText: { color: 'rgba(255,255,255,0.3)', fontFamily: fontFamily.semiBold, fontSize: 11 },
    lockedCentre: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
    mapWrap: {
        height: 128,
        borderRadius: 16,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: BORDER,
        marginBottom: 10,
        backgroundColor: '#1c1c1e',
    },
    pin: {
        width: 34, height: 34, borderRadius: 17, padding: 5,
        borderWidth: 1.5, borderColor: 'rgba(232,210,0,0.6)', alignItems: 'center', justifyContent: 'center',
    },
    pinSelected: { borderColor: GOLD, borderWidth: 2.5 },
    pinLogoImg: { width: 24, height: 24, borderRadius: 12 },
    pinLogoText: { color: '#F2F2F2', fontSize: 13, fontFamily: fontFamily.semiBold, fontWeight: '700', textAlign: 'center' },
    searchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        height: 46,
        borderRadius: 14,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        paddingHorizontal: 14,
        marginBottom: 8,
    },
    searchInput: { flex: 1, color: '#F2F2F2', fontSize: 15, fontFamily: fontFamily.regular, paddingVertical: 0 },
    list: { flex: 1 },
    emptyBox: { paddingVertical: 18, alignItems: 'center' },
    emptyText: { color: DIM, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center' },
    gymRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 9,
        paddingHorizontal: 12,
        borderRadius: 14,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        marginBottom: 6,
    },
    gymRowSel: { borderColor: 'rgba(232,210,0,0.8)', backgroundColor: 'rgba(232,210,0,0.06)' },
    gymLogo: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    gymLogoImg: { width: 26, height: 26 },
    gymLogoText: { color: 'rgba(255,255,255,0.75)', fontSize: 15, fontFamily: fontFamily.semiBold, fontWeight: '600' },
    gymMeta: { flex: 1 },
    gymName: { color: '#F2F2F2', fontSize: 15, fontFamily: fontFamily.medium, fontWeight: '500' },
    gymAddr: { color: 'rgba(255,255,255,0.42)', fontSize: 12.5, fontFamily: fontFamily.light, marginTop: 1 },
    requestRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 4 },
    requestText: { color: DIM, fontSize: 13, fontFamily: fontFamily.regular },
    requestLink: { color: GOLD, fontFamily: fontFamily.medium, fontWeight: '500' },
    modalScrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', paddingHorizontal: 28 },
    modalCard: { backgroundColor: '#1a1a1c', borderRadius: 20, borderWidth: 1, borderColor: BORDER, padding: 22 },
    modalTitle: { color: '#F2F2F2', fontSize: 20, fontFamily: fontFamily.semiBold, fontWeight: '700' },
    modalSub: { color: DIM, fontSize: 13, fontFamily: fontFamily.regular, lineHeight: 19, marginTop: 6, marginBottom: 16 },
    modalInput: {
        height: 48, borderRadius: 12, backgroundColor: CARD_BG, borderWidth: 1, borderColor: BORDER,
        paddingHorizontal: 14, color: '#F2F2F2', fontSize: 15, fontFamily: fontFamily.regular, marginBottom: 10,
    },
    modalSubmit: {
        height: 50, borderRadius: 25, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center', marginTop: 6,
    },
    modalSubmitDisabled: { opacity: 0.4 },
    modalSubmitLabel: { color: '#0a0a0a', fontSize: 12, fontFamily: fontFamily.semiBold, fontWeight: '700', letterSpacing: 1.5 },
    modalCancel: { color: DIM, fontSize: 14, fontFamily: fontFamily.regular, textAlign: 'center', paddingVertical: 14 },
    sentBox: { alignItems: 'center', paddingVertical: 16 },
    sentTitle: { color: '#F2F2F2', fontSize: 20, fontFamily: fontFamily.semiBold, fontWeight: '700', marginTop: 12 },
    sentBody: { color: DIM, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center', marginTop: 6 },
});
