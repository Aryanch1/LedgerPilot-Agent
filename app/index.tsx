// LedgerPilot mobile and web app. Author: Aryanmouli Cherupalli.
// Plain language money helper: expense and income logging, budgets,
// savings goals, recurring bills, debt and compound maths, bill
// splitting, breakdowns, CSV export, approval inbox,
// preference memory, reminders, follow ups and a daily briefing.
// Gemini governs general questions when a key is present; otherwise
// the app says plainly that it is in offline demo mode.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { blankState, handle, LedgerState } from '../lib/engine';
import { geminiAnswer } from '../lib/gemini';

const STORAGE_KEY = 'ledgerpilot-state-v1';
const KEY_STORAGE = 'ledgerpilot-gemini-key';
const CHIPS = ['briefing', 'balance', 'budgets', 'breakdown', 'help'];

interface Message {
  who: 'you' | 'ledger';
  text: string;
}

export default function Home() {
  const [state, setState] = useState<LedgerState>(blankState());
  const [messages, setMessages] = useState<Message[]>([
    {
      who: 'ledger',
      text: 'Log money in plain words. Try: spent 42 on groceries',
    },
  ]);
  const [input, setInput] = useState('');
  const [userKey, setUserKey] = useState('');
  const [mode, setMode] = useState('Offline demo mode');
  const scrollRef = useRef<any>(null);

  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        if (saved) setState({ ...blankState(), ...JSON.parse(saved) });
        const savedKey = await AsyncStorage.getItem(KEY_STORAGE);
        if (savedKey) {
          setUserKey(savedKey);
          setMode('Gemini live (your key)');
        }
      } catch {
        // first run, blank state is fine
      }
    })();
  }, []);

  const persist = async (next: LedgerState) => {
    setState({ ...next });
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable, state still lives for this session
    }
  };

  const send = async (raw?: string) => {
    const command = (raw ?? input).trim();
    if (!command) return;
    setInput('');
    setMessages((prev) => [...prev, { who: 'you', text: command }]);

    const working = JSON.parse(JSON.stringify(state)) as LedgerState;
    let result = handle(working, command, { mode: userKey ? 'live' : 'demo' });

    if (result.tool === 'demo') {
      const gemini = await geminiAnswer(command, working.preferences, userKey || undefined);
      if (gemini.mode === 'live' && gemini.text) {
        result = handle(working, command, { geminiAnswer: gemini.text, mode: 'live' });
        setMode('Gemini live');
      } else {
        setMode('Offline demo mode');
      }
    }

    await persist(result.state);
    setMessages((prev) => [...prev, { who: 'ledger', text: result.reply }]);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const voice = () => {
    if (Platform.OS === 'web') {
      const w = window as unknown as Record<string, unknown>;
      const Recognition = (w.SpeechRecognition || w.webkitSpeechRecognition) as
        | (new () => { onresult: (event: { results: { transcript: string }[][] }) => void; start: () => void })
        | undefined;
      if (Recognition) {
        const recognition = new Recognition();
        recognition.onresult = (event) => {
          const transcript = event.results[0][0].transcript;
          setInput(transcript);
          send(transcript);
        };
        recognition.start();
        return;
      }
    }
    setMessages((prev) => [
      ...prev,
      { who: 'ledger', text: 'Voice input is not available here, so typed input stays on. Type your command below.' },
    ]);
  };

  const speakLast = () => {
    const last = [...messages].reverse().find((m) => m.who === 'ledger');
    if (Platform.OS === 'web' && last && 'speechSynthesis' in window) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(last.text.slice(0, 300)));
    } else {
      setMessages((prev) => [
        ...prev,
        { who: 'ledger', text: 'Voice output is not available here. The reply above is the full answer in text.' },
      ]);
    }
  };

  const saveKey = async (value: string) => {
    setUserKey(value);
    setMode(value.trim() ? 'Gemini live (your key)' : 'Offline demo mode');
    try {
      await AsyncStorage.setItem(KEY_STORAGE, value);
    } catch {
      // key stays in memory for this session only
    }
  };

  const pending = state.approvals.filter((a) => a.status === 'pending').length;
  const goalCount = state.goals.length;
  const billCount = state.bills.length;

  return (
    <View style={styles.screen}>
      <View style={styles.headerRow}>
        <View style={styles.mark}>
          <Text style={styles.markText}>LP</Text>
        </View>
        <View>
          <Text style={styles.title}>LedgerPilot</Text>
          <Text style={styles.subtitle}>Plain words in. Clear money out.</Text>
        </View>
      </View>
      <Text style={styles.mode}>{mode}{pending ? `  ·  ${pending} approval${pending > 1 ? 's' : ''} waiting` : ''}</Text>

      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statNumber}>{state.transactions.length}</Text>
          <Text style={styles.statLabel}>entries logged</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statNumber}>{goalCount}</Text>
          <Text style={styles.statLabel}>savings goals</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statNumber}>{billCount}</Text>
          <Text style={styles.statLabel}>recurring bills</Text>
        </View>
      </View>

      <View style={styles.chips}>
        {CHIPS.map((chip) => (
          <Pressable key={chip} style={styles.chip} onPress={() => send(chip)}>
            <Text style={styles.chipText}>{chip}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView ref={scrollRef} style={styles.chat} contentContainerStyle={styles.chatContent}>
        {messages.map((message, index) => (
          <View key={index} style={[styles.bubble, message.who === 'you' ? styles.you : styles.ledger]}>
            <Text style={message.who === 'you' ? styles.youText : styles.ledgerText}>{message.text}</Text>
          </View>
        ))}
      </ScrollView>

      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="spent 42 on groceries"
          placeholderTextColor="#7FA98F"
          multiline
        />
        <Pressable style={styles.voiceButton} onPress={voice}>
          <Text style={styles.voiceText}>Voice</Text>
        </Pressable>
        <Pressable style={styles.sendButton} onPress={() => send()}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
      <View style={styles.row}>
        <TextInput
          style={styles.keyInput}
          value={userKey}
          onChangeText={saveKey}
          placeholder="Paste your free Gemini key (optional, stays on this device)"
          placeholderTextColor="#7FA98F"
          secureTextEntry
        />
        <Pressable style={styles.voiceButton} onPress={speakLast}>
          <Text style={styles.voiceText}>Speak</Text>
        </Pressable>
      </View>
      <Text style={styles.footer}>Built by Aryanmouli Cherupalli · MIT License</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0C2118', padding: 20, paddingTop: 48 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  mark: {
    width: 54, height: 54, borderRadius: 16, backgroundColor: '#F5C542',
    alignItems: 'center', justifyContent: 'center',
  },
  markText: { fontFamily: 'SpaceGrotesk_700Bold', fontSize: 20, color: '#0C2118' },
  title: { fontFamily: 'SpaceGrotesk_700Bold', fontSize: 32, color: '#F2FBF5' },
  subtitle: { fontFamily: 'Inter_400Regular', fontSize: 14, color: '#B9DCC7', marginTop: 2 },
  mode: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: '#FFD970', marginTop: 12 },
  statsRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  statCard: {
    flex: 1, backgroundColor: '#143527', borderRadius: 14, padding: 12,
    borderWidth: 1, borderColor: '#1F4D38', alignItems: 'center',
  },
  statNumber: { fontFamily: 'SpaceGrotesk_700Bold', fontSize: 22, color: '#F5C542' },
  statLabel: { fontFamily: 'Inter_400Regular', fontSize: 11, color: '#B9DCC7', marginTop: 2, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  chip: { backgroundColor: '#1F4D38', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: '#F2FBF5' },
  chat: { flex: 1, marginTop: 14 },
  chatContent: { gap: 10, paddingBottom: 8 },
  bubble: { borderRadius: 16, padding: 12, maxWidth: '88%' },
  you: { backgroundColor: '#F5C542', alignSelf: 'flex-end' },
  ledger: { backgroundColor: '#143527', alignSelf: 'flex-start', borderWidth: 1, borderColor: '#1F4D38' },
  youText: { fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 20, color: '#0C2118' },
  ledgerText: { fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 20, color: '#F2FBF5' },
  row: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'center' },
  input: {
    flex: 1, backgroundColor: '#143527', color: '#F2FBF5', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 12, fontFamily: 'Inter_400Regular', fontSize: 15,
    borderWidth: 1, borderColor: '#1F4D38', maxHeight: 120,
  },
  keyInput: {
    flex: 1, backgroundColor: '#102A1E', color: '#F2FBF5', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 10, fontFamily: 'Inter_400Regular', fontSize: 13,
    borderWidth: 1, borderColor: '#1F4D38',
  },
  sendButton: { backgroundColor: '#F5C542', borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12 },
  sendText: { fontFamily: 'Inter_700Bold', fontSize: 15, color: '#0C2118' },
  voiceButton: { backgroundColor: '#1F4D38', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  voiceText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: '#F2FBF5' },
  footer: { fontFamily: 'Inter_400Regular', fontSize: 12, color: '#7FA98F', textAlign: 'center', marginTop: 12 },
});
