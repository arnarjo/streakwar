import React from 'react';
import { Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { LeagueTab } from '../components/LeagueTab';
import { RankingsTab } from '../components/RankingsTab';

const original = Dimensions.get('window');
afterEach(() => Dimensions.set({ window: original }));

const secondLines = () => screen.root.findAll(
  (n: { type: unknown; props: { style?: ViewStyle } }) => n.type === 'View' && StyleSheet.flatten(n.props.style)?.width === '100%');
const ids = Array.from({ length: 10 }, (_, i) => (i === 6 ? 'me' : `u${i}`));

// Rows with two buttons stack on 360 dp phones too; every other row only at large fonts.
it.each([
  { width: 411, fontScale: 1, twoButtons: false, rest: false },
  { width: 360, fontScale: 1, twoButtons: true, rest: false },
  { width: 360, fontScale: 1.3, twoButtons: true, rest: true },
  { width: 411, fontScale: 2, twoButtons: true, rest: true },
])('moves points and buttons to a second line only where the name has no room ($width dp, font $fontScale)', ({ width, fontScale, twoButtons, rest }) => {
  Dimensions.set({ window: { width, height: 800, scale: 3, fontScale } });

  const rankings = render(<RankingsTab
    data={ids.map((id, i) => ({ id, username: `malik_88593${i}`, full_name: `Malik Test ${i}`, total_points: 2 }))}
    tab="world" loading={false} onRefresh={jest.fn()} onBrowseMembers={jest.fn()} userId="me"
    following={new Set()} onFollow={jest.fn()} onUnfollow={jest.fn()} nudgedToday={new Set()} onNudge={jest.fn()}
    myRank={12} footerUserInData={false} footerMyPts={1} footerMyInitials="AT" profile={{ full_name: 'Anna Taylor', username: 'anna' }}
  />);
  expect(secondLines()).toHaveLength((twoButtons ? 9 : 0) + (rest ? 2 : 0));
  expect(screen.getByText('@malik_885939').props.numberOfLines).toBe(twoButtons ? 1 : undefined);
  expect(screen.getByText('@anna').props.numberOfLines).toBe(rest ? 1 : undefined);
  for (const rank of ['#10', '#12']) expect(screen.getByText(rank).props.numberOfLines).toBe(1);
  rankings.unmount();

  render(<LeagueTab
    leagueMembers={ids.map((user_id, i) => ({ user_id, username: `malik${i}`, full_name: `Malik Test ${i}`, weekly_points: 2 })) as never}
    myTier="silver" loading={false} onRefresh={jest.fn()} userId="me" nudgedToday={new Set()} onNudge={jest.fn()} daysLeft={6} onBrowseMembers={jest.fn()}
  />);
  expect(secondLines()).toHaveLength(rest ? 10 : 0);
  expect(screen.getByText('#10').props.numberOfLines).toBe(1);
});
