import React from 'react';
import { Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { RankingsTab } from '../components/RankingsTab';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

// Widths and font sizes from the AI testers' phones: stacked rows only where the name had no room.
it.each([
  { width: 360, fontScale: 1, stacked: false },
  { width: 411, fontScale: 1, stacked: false },
  { width: 360, fontScale: 1.3, stacked: true },
  { width: 411, fontScale: 2, stacked: true },
])('gives names the full row at large fonts only ($width dp, font $fontScale)', ({ width, fontScale, stacked }) => {
  Dimensions.set({ window: { width, height: 800, scale: 3, fontScale } });
  render(<RankingsTab
    data={Array.from({ length: 10 }, (_, i) => ({ id: `u${i}`, username: `malik_88593${i}`, full_name: `Malik Test ${i}`, total_points: 2 }))}
    tab="world" loading={false} onRefresh={jest.fn()} onBrowseMembers={jest.fn()} userId="me"
    following={new Set()} onFollow={jest.fn()} onUnfollow={jest.fn()} nudgedToday={new Set()} onNudge={jest.fn()}
    myRank={12} footerUserInData={false} footerMyPts={1} footerMyInitials="AT" profile={{ full_name: 'Anna Taylor', username: 'anna' }}
  />);

  // Ten rows and the pinned footer each break onto a second line.
  const secondLines = screen.root.findAll(
    (n: { type: unknown; props: { style?: ViewStyle } }) => n.type === 'View' && StyleSheet.flatten(n.props.style)?.width === '100%');
  expect(secondLines).toHaveLength(stacked ? 11 : 0);
  for (const handle of ['@malik_885939', '@anna']) {
    expect(screen.getByText(handle).props.numberOfLines).toBe(stacked ? 1 : undefined);
  }
  for (const rank of ['#10', '#12']) expect(screen.getByText(rank).props.numberOfLines).toBe(1);
});
