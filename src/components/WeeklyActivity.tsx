import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { addDays, format, parseISO, subWeeks } from 'date-fns';
import { startOfLocalWeek, toLocalDate } from '../lib/dateUtils';
import { C, F } from '../theme';

export const PREVIOUS_ACTIVITY_WEEKS = 12;

export function WeeklyActivity({ counts, today }: { counts: Map<string, number>; today: string }) {
  const [weeksAgo, setWeeksAgo] = useState(0);
  const { width, fontScale } = useWindowDimensions();
  const listLayout = width / fontScale < 310;
  const start = subWeeks(startOfLocalWeek(parseISO(today)), weeksAgo);
  const end = addDays(start, 6);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    const key = toLocalDate(date);
    return { date, key, count: counts.get(key) ?? 0, future: key > today };
  });
  const active = days.filter(d => !d.future && d.count > 0).length;
  const workouts = days.reduce((sum, d) => sum + (d.future ? 0 : d.count), 0);

  return (
    <View style={s.section}>
      <View style={s.top}>
        <View style={s.heading}>
          <Text style={s.title} accessibilityRole="header">{weeksAgo === 0 ? 'This week' : weeksAgo === 1 ? 'Last week' : 'Weekly activity'}</Text>
          <Text style={s.secondary}>{format(start, start.getFullYear() === end.getFullYear() ? 'MMM d' : 'MMM d, yyyy')} – {format(end, 'MMM d, yyyy')}</Text>
        </View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous week" disabled={weeksAgo === PREVIOUS_ACTIVITY_WEEKS}
          accessibilityState={{ disabled: weeksAgo === PREVIOUS_ACTIVITY_WEEKS }} style={s.arrow} onPress={() => setWeeksAgo(n => Math.min(PREVIOUS_ACTIVITY_WEEKS, n + 1))}>
          <Text style={[s.arrowText, weeksAgo === PREVIOUS_ACTIVITY_WEEKS && s.disabled]}>‹</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next week" disabled={weeksAgo === 0}
          accessibilityState={{ disabled: weeksAgo === 0 }} style={s.arrow} onPress={() => setWeeksAgo(n => Math.max(0, n - 1))}>
          <Text style={[s.arrowText, weeksAgo === 0 && s.disabled]}>›</Text>
        </TouchableOpacity>
      </View>
      <Text style={s.summary}>{active} active {active === 1 ? 'day' : 'days'} · {workouts} {workouts === 1 ? 'workout' : 'workouts'}</Text>
      <Text style={s.secondary}>Workouts per day</Text>
      <View style={listLayout ? s.list : s.week}>
        {days.map(({ date, key, count, future }) => (
          <View key={key} style={listLayout ? s.row : s.day} accessible
            accessibilityLabel={`${format(date, 'EEEE, MMMM d')}, ${future ? 'upcoming' : `${count} ${count === 1 ? 'workout' : 'workouts'}`}${key === today ? ', today' : ''}`}>
            <Text style={[s.dayLabel, key === today && s.today]}>{key === today ? 'Today' : format(date, listLayout ? 'EEEE' : 'EEE')}</Text>
            <Text style={[s.value, !future && count > 0 && s.active]}>{future ? (listLayout ? 'Upcoming' : '–') : count}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginBottom: 24, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  heading: { flex: 1, gap: 3 },
  title: { color: C.text, fontFamily: F.bold, fontSize: 20 },
  secondary: { color: C.muted, fontFamily: F.ui, fontSize: 13 },
  arrow: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  arrowText: { color: C.primary, fontSize: 29, fontFamily: F.medium },
  disabled: { color: C.dimmed, opacity: 0.5 },
  summary: { color: C.text, fontFamily: F.bold, fontSize: 18, marginTop: 2 },
  week: { flexDirection: 'row', gap: 3 },
  list: { gap: 6 },
  day: { flex: 1, gap: 7, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dayLabel: { color: C.text2, fontFamily: F.medium, fontSize: 12 },
  today: { color: C.primary, fontFamily: F.bold },
  value: { color: C.muted, minWidth: 28, textAlign: 'center', fontFamily: F.bold, fontSize: 16, paddingVertical: 5 },
  active: { backgroundColor: C.primary, color: C.onPrimary, borderRadius: 8, overflow: 'hidden', paddingHorizontal: 3 },
});
