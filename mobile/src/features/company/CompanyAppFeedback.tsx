import { useState } from 'react';
import { Text } from 'react-native';
import { useApi } from '../../lib/query';
import { ControlButton, Disclosure } from '../../ui/DomainControls';
import { Empty, Loading, Section } from '../../ui/components';
import { useTheme } from '../../ui/theme';

type FeedbackPage = {
  items: { id: string; message: string; created_at: string }[];
  next_cursor: string | null;
};

export function CompanyAppFeedback() {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const cursor = history.at(-1);
  const path = '/api/v1/company/app-feedback/' + (cursor ? '?before=' + encodeURIComponent(cursor) : '');
  const query = useApi<FeedbackPage>(open ? path : null);
  const { colors } = useTheme();
  const next = query.data?.next_cursor;
  return <Disclosure title="App feedback" expanded={open} onExpandedChange={setOpen}>
    {open ? <>
      <ControlButton title="Refresh feedback" busy={query.isRefetching} onPress={() => {
        if (history.length) setHistory([]);
        else void query.refetch();
      }} />
      {query.isPending ? <Loading label="Loading feedback…" /> : query.isError || !query.data
        ? <Empty title="Feedback could not load" onRetry={() => void query.refetch()} />
        : query.data.items.length ? query.data.items.map(item => <Section key={item.id} title={new Date(item.created_at).toLocaleString()}>
          <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 23 }}>{item.message}</Text>
        </Section>) : <Empty title="No feedback on this page" />}
      {history.length ? <ControlButton title="Newer feedback" onPress={() => setHistory(current => current.slice(0, -1))} /> : null}
      {!query.isError && next ? <ControlButton title="Older feedback" onPress={() => setHistory(current => [...current, next])} /> : null}
    </> : null}
  </Disclosure>;
}
