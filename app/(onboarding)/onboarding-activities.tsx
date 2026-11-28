import { useOnboardingCard } from '@/components/onboarding/OnboardingCardContext';
import { Body, Eyebrow, Headline, PrimaryButton, Tray } from '@/components/onboarding/Tray';
import { type ActivitySelection, type CatalogActivity } from '@/constants/activityCatalog';
import { fontFamily } from '@/constants/tokens';
import { useAuth } from '@/context/AuthContext';
import { useHealthProviders } from '@/hooks/useHealthProviders';
import { updateActivitySelections } from '@/lib/api/user';
import { supportedActivitiesFor, WEARABLE_PROVIDERS, type HealthProviderId } from '@/lib/health/providers';
import {
    DEFAULT_SELECTIONS,
    countObservedTypes,
    moveTiles,
    preselectFromObserved,
    toggleMove,
} from '@/lib/onboarding/activities';
import { nextRoute } from '@/lib/onboarding/flow';
import { supabase } from '@/lib/supabase';
import { MAX_RING_SLOTS } from '@/lib/weeklyActivities';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

const GOLD = '#E8D200';
const CARD_BG = 'rgba(40,40,40,0.85)';
const BORDER = 'rgba(255,255,255,0.08)';

// Each pick powers one ring; up to MAX_RING_SLOTS picks, at least one.
const MAX_PICKS = MAX_RING_SLOTS;
const MIN_PICKS = 1;
/** How far back synced sessions are consulted for pre-ticking. */
const OBSERVED_LOOKBACK_DAYS = 30;

const NEXT_SCREEN = nextRoute('/onboarding-activities')!;

function TileIcon({ activity, color, size = 22 }: { activity: CatalogActivity; color: string; size?: number }) {
    return activity.iconLib === 'material-community'
        ? <MaterialCommunityIcons name={activity.icon as any} size={size} color={color} />
        : <Ionicons name={activity.icon as any} size={size} color={color} />;
}

/**
 * Step 3 — Move. Eight picture tiles, with search for the rest of the catalog.
 * Each pick lights a ring on the card: the same rings they will meet on Home.
 *
 * Nothing is ticked for them, Gym included — see lib/onboarding/activities.ts.
 * Everyone goes on to the gym map whatever they picked; a member who did not
 * pick Gym can carry on from there without choosing one.
 */
export default function OnboardingActivitiesScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const providers = useHealthProviders();
    const { user, session } = useAuth();
    const card = useOnboardingCard();

    // A member resuming onboarding gets their saved picks back.
    const [selections, setSelections] = useState<ActivitySelection[]>(() => {
        const saved = session?.user?.user_metadata?.activity_selections;
        return Array.isArray(saved) && saved.length > 0 ? (saved as ActivitySelection[]).slice(0, MAX_PICKS) : DEFAULT_SELECTIONS;
    });
    const [query, setQuery] = useState('');
    const [fullNudge, setFullNudge] = useState(false);
    const touchedRef = useRef(selections.length > 0);
    const selectionsRef = useRef(selections);
    selectionsRef.current = selections;

    // Sessions a connected watch has already synced are the best guess at what
    // this person does — pre-tick from them, unless they have started picking.
    useEffect(() => {
        const uid = user?.id;
        if (!uid || touchedRef.current) return;
        let cancelled = false;
        try {
            supabase
                .from('activity_sessions')
                .select('type')
                .eq('user_id', uid)
                .neq('type', 'sleep')
                .gte('started_at', new Date(Date.now() - OBSERVED_LOOKBACK_DAYS * 86_400_000).toISOString())
                .limit(500)
                .then(({ data }) => {
                    if (cancelled || touchedRef.current) return;
                    const counts = countObservedTypes(data ?? []);
                    if (Object.keys(counts).length === 0) return;
                    setSelections(preselectFromObserved(counts, { max: MAX_PICKS }));
                }, () => { /* nothing pre-ticked */ });
        } catch { /* nothing pre-ticked */ }
        return () => { cancelled = true; };
    }, [user?.id]);

    // The rings show the picks. A pick that flew in lands itself (below); this
    // covers everything else — removals, the pre-tick, a resumed session.
    const { patch, flyTo } = card;
    const flying = useRef(0);
    useEffect(() => {
        if (flying.current === 0) patch({ moves: selections });
    }, [selections, patch]);

    const connectedIds = useMemo<HealthProviderId[]>(
        () => providers.rows.filter(r => !!r.connection).map(r => r.meta.id),
        [providers.rows],
    );
    // Honest trackability: auto = the phone baseline + what a connected WEARABLE
    // covers. Native health alone is deliberately excluded — Apple Health / Health
    // Connect only contain sports/dance/swim workouts when a watch (or another
    // app) writes them.
    const autoBuckets = useMemo(
        () => supportedActivitiesFor(connectedIds.filter(id => WEARABLE_PROVIDERS.includes(id))),
        [connectedIds],
    );

    const tiles = useMemo(() => moveTiles(query, selections), [query, selections]);
    const tileRefs = useRef(new Map<string, View | null>());
    const shake = useRef(new Animated.Value(0)).current;

    function onPressTile(activity: CatalogActivity) {
        touchedRef.current = true;
        const result = toggleMove(selectionsRef.current, activity, MAX_PICKS);
        if (result.kind === 'full') {
            setFullNudge(true);
            shake.setValue(0);
            Animated.sequence([
                Animated.timing(shake, { toValue: 1, duration: 60, useNativeDriver: true }),
                Animated.timing(shake, { toValue: -1, duration: 90, useNativeDriver: true }),
                Animated.timing(shake, { toValue: 0, duration: 60, useNativeDriver: true }),
            ]).start();
            return;
        }
        setFullNudge(false);
        setSelections(result.next);
        if (result.kind === 'removed') return;
        // The icon flies from the tile to its ring; the ring lights when it lands.
        flying.current += 1;
        flyTo(tileRefs.current.get(activity.slug), `ring:${result.index}`, () => <TileIcon activity={activity} color={GOLD} size={18} />)
            .finally(() => {
                flying.current -= 1;
                if (flying.current === 0) patch({ moves: selectionsRef.current });
            });
    }

    const handleContinue = () => {
        // Persist in the background — the next screen doesn't read preferences,
        // so don't block the transition on the network round-trips.
        updateActivitySelections(selections).catch(() => {});
        patch({ moves: selections });
        router.push(NEXT_SCREEN);
    };

    const canContinue = selections.length >= MIN_PICKS && selections.length <= MAX_PICKS;
    const remaining = MAX_PICKS - selections.length;
    const hint = fullNudge
        ? t('onboarding:activities.hint.full', { max: MAX_PICKS })
        : selections.length < MIN_PICKS
            ? t('onboarding:activities.hint.pickOne')
            : remaining > 0
                ? t('onboarding:activities.hint.roomLeft', { count: remaining })
                : null;

    return (
        <Tray
            footer={
                <>
                    {!!hint && <Text style={styles.hint}>{hint}</Text>}
                    <PrimaryButton label={t('onboarding:activities.continue')} onPress={handleContinue} disabled={!canContinue} />
                </>
            }
        >
            <Eyebrow>{t('onboarding:activities.eyebrow')}</Eyebrow>
            <Headline i18nKey="onboarding:activities.headline" />
            <Body>{t('onboarding:activities.body', { max: MAX_PICKS })}</Body>

            <Animated.View style={[styles.grid, { transform: [{ translateX: shake.interpolate({ inputRange: [-1, 1], outputRange: [-5, 5] }) }] }]}>
                {tiles.length === 0 ? (
                    <Text style={styles.empty}>{t('onboarding:picker.noResults', { query: query.trim() })}</Text>
                ) : tiles.map(activity => {
                    const selected = selections.some(s => s.slug === activity.slug);
                    const auto = autoBuckets.has(activity.bucket);
                    return (
                        <Pressable
                            key={activity.slug}
                            ref={node => { tileRefs.current.set(activity.slug, node as unknown as View | null); }}
                            collapsable={false}
                            style={[styles.tile, selected && styles.tileOn]}
                            onPress={() => onPressTile(activity)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected }}
                            accessibilityLabel={activity.label}
                            testID={`move-${activity.slug}`}
                        >
                            <TileIcon activity={activity} color={selected ? GOLD : 'rgba(255,255,255,0.7)'} />
                            <Text style={styles.tileLabel} numberOfLines={1}>{activity.label}</Text>
                            {selected ? (
                                <View style={styles.tick}><Ionicons name="checkmark" size={12} color="#0a0a0a" /></View>
                            ) : (
                                <Text style={styles.tag}>{auto ? t('onboarding:picker.autoTag') : t('onboarding:picker.logTag')}</Text>
                            )}
                        </Pressable>
                    );
                })}
            </Animated.View>

            <View style={styles.search}>
                <Ionicons name="search" size={16} color="rgba(255,255,255,0.4)" />
                <TextInput
                    style={styles.searchInput}
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('onboarding:picker.searchPlaceholder')}
                    placeholderTextColor="rgba(255,255,255,0.3)"
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="search"
                />
                {query.length > 0 && (
                    <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('common:actions.cancel')}>
                        <Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.4)" />
                    </Pressable>
                )}
            </View>
        </Tray>
    );
}

const styles = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginBottom: 10 },
    tile: {
        width: '48.6%',
        height: 56,
        borderRadius: 16,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingLeft: 13,
        paddingRight: 11,
    },
    tileOn: { borderColor: 'rgba(232,210,0,0.75)', backgroundColor: 'rgba(232,210,0,0.07)' },
    tileLabel: { flex: 1, color: '#F2F2F2', fontFamily: fontFamily.regular, fontSize: 14.5 },
    tag: { color: 'rgba(255,255,255,0.28)', fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 8.5, letterSpacing: 1.4 },
    tick: { width: 20, height: 20, borderRadius: 10, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center' },
    empty: { color: 'rgba(255,255,255,0.45)', fontFamily: fontFamily.light, fontSize: 13.5, paddingVertical: 14 },
    search: {
        height: 46,
        borderRadius: 14,
        backgroundColor: CARD_BG,
        borderWidth: 1,
        borderColor: BORDER,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 14,
    },
    searchInput: { flex: 1, color: '#F2F2F2', fontFamily: fontFamily.regular, fontSize: 15, paddingVertical: 0 },
    hint: { color: 'rgba(255,255,255,0.4)', fontFamily: fontFamily.light, fontSize: 12.5, textAlign: 'center', marginBottom: 4 },
});
