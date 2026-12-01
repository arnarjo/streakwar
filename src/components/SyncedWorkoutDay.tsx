import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { format, isToday, isYesterday, parseISO } from 'date-fns';
import { SOURCE_LABELS, type WorkoutPost } from '../types/database';
import { C, F } from '../theme';

type Props = {
  posts: WorkoutPost[];
  onEarlier?: () => void;
  onNewer?: () => void;
  renderWorkout: (post: WorkoutPost) => React.ReactElement;
};

const distance = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export function SyncedWorkoutDay({ posts, onEarlier, onNewer, renderWorkout }: Props) {
  const [visible, setVisible] = useState(0);
  const first = posts[0];
  if (!first) return null;
  const date = parseISO(first.workout_date);
  const day = isToday(date) ? 'Today' : isYesterday(date) ? 'Yesterday' : format(date, 'MMM d, yyyy');
  const count = posts.length;
  const walking = posts.every(p => p.activity_type === 'walk');
  const activity = walking ? 'walk' : 'workout';
  const km = posts.reduce((sum, p) => sum + (p.distance_km ?? 0), 0);
  const minutes = posts.reduce((sum, p) => sum + (p.duration_minutes ?? 0), 0);
  const sources = [...new Set(posts.map(p => SOURCE_LABELS[p.source]))].join(', ');
  const metrics = [
    `${count} ${activity}${count === 1 ? '' : 's'}`,
    km > 0 && `${km < 0.005 ? '<0.01' : distance.format(km)} km`,
    minutes > 0 && `${minutes} min`,
  ].filter(Boolean).join(' · ');
  const expanded = visible > 0;
  return (
    <View style={s.section}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={`Your synced activity. ${day}. ${sources}. ${metrics}`}
        style={s.toggle} onPress={() => setVisible(expanded ? 0 : 5)}>
        <View style={s.copy}>
          <Text style={s.label}>Your synced activity</Text>
          <Text style={s.metrics}>{metrics}</Text>
          <Text style={s.meta}>{day} · {sources}</Text>
        </View>
        <Text style={s.link}>{expanded ? 'Hide' : 'View'}</Text>
      </TouchableOpacity>
      {expanded && <>
        {posts.slice(0, visible).map(post => <React.Fragment key={post.id}>{renderWorkout(post)}</React.Fragment>)}
        {count > visible && <TouchableOpacity accessibilityRole="button" style={s.action} onPress={() => setVisible(visible + 5)}>
          <Text style={s.link}>Show more workouts</Text>
        </TouchableOpacity>}
        <View style={s.navigation}>
          {onEarlier && <TouchableOpacity accessibilityRole="button" style={s.action} onPress={() => { setVisible(5); onEarlier(); }}>
            <Text style={s.link}>Earlier day</Text>
          </TouchableOpacity>}
          {onNewer && <TouchableOpacity accessibilityRole="button" style={s.action} onPress={() => { setVisible(5); onNewer(); }}>
            <Text style={s.link}>Newer day</Text>
          </TouchableOpacity>}
        </View>
      </>}
    </View>
  );
}

const s = StyleSheet.create({
  section: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border, paddingVertical: 4 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  copy: { flex: 1, gap: 3 },
  label: { color: C.text2, fontFamily: F.medium, fontSize: 13 },
  metrics: { color: C.text, fontFamily: F.bold, fontSize: 18 },
  meta: { color: C.muted, fontFamily: F.ui, fontSize: 13 },
  link: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
  navigation: { flexDirection: 'row', gap: 24 },
  action: { minHeight: 44, justifyContent: 'center' },
});
