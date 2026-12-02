/**
 * CHO → sector workers: compose an NHM work message (speak or type), choose who gets it, how urgent
 * and by when; see how many workers have read / completed each message; withdraw (soft-delete).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { Megaphone, Send, Eye, CircleCheck, Undo2, AlertTriangle, CalendarClock } from 'lucide-react-native';
import { BroadcastApi, BroadcastAudience, BroadcastPriority, SentBroadcast } from '../api/broadcastApi';
import { Card, Button, Field, Segmented, Chips, Sheet, StatusPill, SectionTitle, color, space, text, useTr } from '../ui';

const isoInDays = (days: number) => {
  const d = new Date(Date.now() + days * 86400000);
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const formatDue = (iso?: string | null) => {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : null;
};

type DueChoice = 'none' | '0' | '3' | '7';

export const ChoBroadcastPanel: React.FC = () => {
  const tr = useTr();
  const [sent, setSent] = useState<SentBroadcast[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<BroadcastPriority>('NORMAL');
  const [audience, setAudience] = useState<BroadcastAudience>('ASHA');
  const [due, setDue] = useState<DueChoice>('3');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<SentBroadcast | null>(null);

  const load = useCallback(async () => {
    try {
      setSent(await BroadcastApi.sent());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const reset = () => {
    setTitle('');
    setMessage('');
    setPriority('NORMAL');
    setAudience('ASHA');
    setDue('3');
    setStatus(null);
  };

  const errorText = (code?: string) =>
    code === 'OFFLINE'
        ? tr('No network — internet is required to send messages', 'नेटवर्क नाही — संदेश पाठवण्यासाठी इंटरनेट आवश्यक आहे')
        : code === 'NO_SECTOR'
            ? tr('No workers in your sector yet', 'तुमच्या सेक्टरमध्ये अद्याप कोणताही कार्यकर्ता नाही')
            : code === 'TOO_LONG'
      ?tr('Message is too long', 'संदेश खूप मोठा आहे')
      : tr('Could not send message', 'संदेश पाठवता आला नाही');

const handleSend = async () => {
  if (!title.trim() || !message.trim()) {
    setStatus({ type: 'error', text: tr('Please enter a subject and message', 'कृपया विषय व संदेश भरा') });
    return;
  }
  setSending(true);
  setStatus(null);
  const res = await BroadcastApi.send({
    title: title.trim(),
    message: message.trim(),
    priority,
    audience,
    dueDate: due === 'none' ? null : isoInDays(Number(due)),
  });
  setSending(false);
  if (res.ok) {
    setStatus({ type: 'success', text: tr('Message sent', 'संदेश पाठवला') });
    load();
    setTimeout(() => {
      setComposeOpen(false);
      reset();
    }, 1200);
  } else {
    setStatus({ type: 'error', text: errorText(res.error) });
  }
};

const confirmWithdraw = async () => {
  if (!withdrawTarget) return;
  const ok = await BroadcastApi.withdraw(withdrawTarget.id);
  setWithdrawTarget(null);
  if (ok) load();
};

const audienceLabel = (a: BroadcastAudience) =>
a === 'ASHA' ? tr('All ASHAs', 'सर्व आशा') : a === 'ANM' ? tr('All ANMs', 'सर्व एएनएम') : tr('All workers', 'सर्व कार्यकर्ते');

return (
  <View style={styles.wrap}>
    <SectionTitle label={tr('NHM Messages', 'NHM संदेश')} count={sent.length} />
    <Button
      label={tr('Send message to workers', 'कार्यकर्त्यांना संदेश पाठवा')}
      icon={Megaphone}
      variant="secondary"
      onPress={() => {
        reset();
        setComposeOpen(true);
      }}
    />

    {loadFailed ? (
        <Text style={text.caption}>{tr('Could not load sent messages', 'पाठवलेले संदेश लोड झाले नाहीत')}</Text>
    ) : null}

    {sent.slice(0, 5).map((b) => (
      <Card key={b.id} tone={b.priority === 'URGENT' ? 'red' : undefined}>
        <View style={styles.head}>
          <Text style={[text.heading, styles.flex]} numberOfLines={2}>
            {b.title}
          </Text>
          {b.priority === 'URGENT' ? <StatusPill tone="red" icon={AlertTriangle} label={tr('Urgent', 'तातडीचे')} /> : null}
        </View>
        <Text style={text.caption}>
          {audienceLabel(b.audience)}
          {formatDue(b.dueDate) ? ` · ${tr('Due date', 'अंतिम तारीख')} ${formatDue(b.dueDate)}` : ''}
        </Text>
        <Text style={[text.body, styles.message]} numberOfLines={3}>
          {b.message}
        </Text>
        <View style={styles.statsRow}>
          <StatusPill tone="neutral" icon={Eye} label={`${b.readCount} ${tr('read', 'जणांनी वाचले')}`} />
          <StatusPill tone="green" icon={CircleCheck} label={`${b.doneCount} ${tr('completed', 'जणांनी पूर्ण केले')}`} />
          <View style={styles.flex} />
          <Button label={tr('Withdraw', 'मागे घ्या')} icon={Undo2} variant="ghost" onPress={() => setWithdrawTarget(b)} />
        </View>
      </Card>
    ))}

    {/* Compose */}
      <Sheet visible={composeOpen} onClose={() => setComposeOpen(false)} title={tr('New message', 'नवीन संदेश')} closeLabel={tr('Close', 'बंद करा')}>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          {status ? (
            <Card tone={status.type === 'success' ? 'green' : 'red'}>
              <Text style={[text.body, { color: status.type === 'success' ? color.greenText : color.redText }]}>{status.text}</Text>
            </Card>
          ) : null}
          <Field label={tr('Subject', 'विषय')} value={title} onChangeText={setTitle} maxLength={120} voice="text" placeholder={tr('e.g. Pulse Polio Sunday', 'उदा. पल्स पोलिओ रविवार')} />
          <Field
            label={tr('Message — action required', 'संदेश — काय करायचे आहे')}
            value={message}
            onChangeText={setMessage}
            maxLength={2000}
            multiline
            voice="long"
            helper={tr('Dictate by voice; speaking again appends text', 'बोलून लिहा; पुन्हा बोलल्यास पुढे जोडले जाईल')}
          />
          <Text style={text.label}>{tr('Send to', 'कोणाला पाठवायचे')}</Text>
          <Segmented
            value={audience}
            onChange={setAudience}
            options={[
              { key: 'ASHA', label: tr('ASHA', 'आशा') },
              { key: 'ANM', label: tr('ANM', 'एएनएम') },
              { key: 'ALL', label: tr('All', 'सर्व') },
            ]}
          />
          <Text style={text.label}>{tr('Priority', 'प्राधान्य')}</Text>
          <Chips
            value={priority}
            onChange={setPriority}
            options={[
              { key: 'NORMAL', label: tr('Normal', 'सामान्य'), tone: 'accent' },
              { key: 'URGENT', label: tr('Urgent', 'तातडीचे'), tone: 'red' },
            ]}
          />
          <View style={styles.dueLabel}>
            <CalendarClock size={18} color={color.muted} strokeWidth={2} />
            <Text style={text.label}>{tr('Due by', 'केव्हापर्यंत')}</Text>
          </View>
          <Chips
            value={due}
            onChange={(v: DueChoice) => setDue(v)}
            options={[
              { key: '0', label: tr('Today', 'आज') },
              { key: '3', label: tr('3 days', '३ दिवस') },
              { key: '7', label: tr('7 days', '७ दिवस') },
              { key: 'none', label: tr('No due date', 'तारीख नाही') },
            ]}
          />
          <Button label={tr('Send', 'पाठवा')} icon={Send} loading={sending} onPress={handleSend} />
        </ScrollView>
      </Sheet>

      {/* Withdraw confirmation (soft-delete on the server) */}
        <Sheet visible={!!withdrawTarget} onClose={() => setWithdrawTarget(null)} title={tr('Withdraw message?', 'संदेश मागे घ्यायचा का?')} closeLabel={tr('Close', 'बंद करा')}>
          <View style={styles.sheetBody}>
            <Text style={text.body}>{withdrawTarget?.title}</Text>
            <Text style={text.caption}>{tr("This message will be removed from workers' phones.", 'हा संदेश कार्यकर्त्यांच्या फोनवरून काढला जाईल.')}</Text>
            <Button label={tr('Yes, withdraw', 'होय, मागे घ्या')} icon={Undo2} variant="danger" onPress={confirmWithdraw} />
            <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" onPress={() => setWithdrawTarget(null)} />
          </View>
        </Sheet>
      </View>
      );
};

      const styles = StyleSheet.create({
        wrap: {gap: space.md },
      flex: {flex: 1 },
      head: {flexDirection: 'row', alignItems: 'center', gap: space.sm },
      message: {marginTop: space.sm },
      statsRow: {flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md, flexWrap: 'wrap' },
      sheetBody: {gap: space.md, paddingBottom: space.xl },
      dueLabel: {flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
