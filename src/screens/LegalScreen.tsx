import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { C, F } from '../theme';

const documents = {
  privacy: { title: 'Privacy Policy', asset: require('../../docs/privacy-policy.html') },
  terms: { title: 'Terms of Service', asset: require('../../docs/terms-of-service.html') },
};

type Section = { kind: string; id?: string; parts: { text: string; href?: string }[] };

function plainText(html: string) {
  return html.replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

async function readDocument(module: number): Promise<Section[]> {
  const asset = await Asset.fromModule(module).downloadAsync();
  if (!asset.localUri) throw new Error('Document unavailable');
  const html = await new File(asset.localUri).text();
  const body = html.split('<body>')[1]?.split('</body>')[0] ?? '';
  return Array.from(body.matchAll(/<(h[23]|p|li)\b([^>]*)>([\s\S]*?)<\/\1>/g), ([, kind, attrs, content]) => {
    const parts: Section['parts'] = [];
    const inner = content.trim();
    let end = 0;
    for (const link of inner.matchAll(/<a href="([^"]+)">([\s\S]*?)<\/a>/g)) {
      if (link.index > end) parts.push({ text: plainText(inner.slice(end, link.index)) });
      parts.push({ text: plainText(link[2]), href: link[1] });
      end = link.index + link[0].length;
    }
    if (end < inner.length) parts.push({ text: plainText(inner.slice(end)) });
    return { kind, id: /\bid="([^"]+)"/.exec(attrs)?.[1], parts };
  });
}

export default function LegalScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'Legal'>) {
  const document = documents[route.params.document];
  const [sections, setSections] = useState<Section[] | null>(null);
  const [retry, setRetry] = useState(0);
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef(new Map<string, number>());
  useEffect(() => {
    let active = true;
    offsets.current.clear();
    scroll.current?.scrollTo({ y: 0, animated: false });
    setSections(null);
    void readDocument(document.asset).then(
      content => { if (active) setSections(content); },
      () => { if (active) setSections([]); },
    );
    return () => { active = false; };
  }, [document.asset, retry]);

  function openLink(href: string) {
    if (href.startsWith('#')) {
      const y = offsets.current.get(href.slice(1));
      if (y !== undefined) scroll.current?.scrollTo({ y, animated: true });
    } else if (href === 'privacy-policy.html') {
      navigation.push('Legal', { document: 'privacy' });
    } else if (href.startsWith('mailto:') || href.startsWith('https://')) {
      void Linking.openURL(href).catch(() => Alert.alert('Could not open link',
        href.startsWith('mailto:') ? `Send your request to ${href.slice(7).split('?')[0]}.` : 'Please try again.'));
    }
  }

  return (
    <SafeAreaView style={s.page}>
      <View style={s.bar}>
        <TouchableOpacity onPress={() => navigation.goBack()} accessibilityRole="button" style={s.action}>
          <Text style={s.actionText}>Back</Text>
        </TouchableOpacity>
      </View>
      <ScrollView ref={scroll} contentContainerStyle={s.content}>
        <Text style={s.title} accessibilityRole="header">{document.title}</Text>
        {sections === null ? <ActivityIndicator color={C.primary} /> : sections.length ? sections.map(({ kind, id, parts }, i) => (
          <Text
            selectable
            key={i}
            onLayout={id ? event => offsets.current.set(id, event.nativeEvent.layout.y) : undefined}
            accessibilityRole={kind.startsWith('h') ? 'header' : 'text'}
            style={kind.startsWith('h') ? s.heading : s.paragraph}
          >{kind === 'li' ? '•  ' : ''}{parts.map((part, index) => part.href ? (
            <Text key={index} accessibilityRole="link" onPress={() => openLink(part.href!)} style={s.link}>{part.text}</Text>
          ) : part.text)}</Text>
        )) : (
          <TouchableOpacity onPress={() => setRetry(retry + 1)} accessibilityRole="button" style={s.action}>
            <Text style={s.actionText}>Could not open the document. Try again.</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  bar: { paddingHorizontal: 20 },
  action: { minHeight: 44, justifyContent: 'center' },
  actionText: { color: C.primary, fontFamily: F.bold, fontSize: 15 },
  content: { padding: 20, paddingTop: 4, gap: 10 },
  title: { color: C.text, fontFamily: F.disp, fontSize: 30 },
  heading: { color: C.text, fontFamily: F.bold, fontSize: 17, marginTop: 10 },
  paragraph: { color: C.text, fontFamily: F.ui, fontSize: 15, lineHeight: 23 },
  link: { color: C.primary, textDecorationLine: 'underline' },
});
