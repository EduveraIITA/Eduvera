import { useEffect, useState } from 'react';
import { useApi } from '../lib/query';
import { Empty, ListGroup, Loading, Notice, Row, SearchField, Section } from '../ui/components';
import { ControlButton } from '../ui/DomainControls';
import { eventMoney } from './EventFields';
import { feesMoney, feesUuid } from './FeesCommandPolicy';

export interface FeesGatewayReview { id: string; invoice_id: string; amount_paise: number; state: string; provider_payment_id: string | null; payment_id: string | null }
type GatewayReviewEntry = FeesGatewayReview & { invoice_reference: string; created_at: string };
type GatewayReviewPage = { results: GatewayReviewEntry[]; next_cursor: string | null };

function matchesGatewayReview(row: FeesGatewayReview | undefined, invoiceId: string | null) {
  return !!row && feesUuid(row.id) && feesUuid(row.invoice_id) && feesMoney(row.amount_paise) && row.state === 'review_required'
    && (!invoiceId || row.invoice_id === invoiceId);
}

export function FeesReconciliation({ schoolId, orderId, invoiceId, cursor, search, onChange }: {
  schoolId: string; orderId: string | null; invoiceId: string | null; cursor: string; search: string;
  onChange(values: Record<string, string>): void;
}) {
  const [draft, setDraft] = useState(search);
  useEffect(() => setDraft(search), [search]);
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/fees/gateway-orders/`;
  const query = new URLSearchParams({ ...(invoiceId ? { invoice_id: invoiceId } : {}), ...(cursor ? { cursor } : {}), search });
  const list = useApi<GatewayReviewPage>(orderId ? null : `${root}?${query}`);
  const exact = useApi<FeesGatewayReview>(feesUuid(orderId) ? `${root}${encodeURIComponent(orderId)}/` : null);
  const exactRow = !exact.isError && exact.data?.id === orderId && matchesGatewayReview(exact.data, invoiceId) ? exact.data : undefined;
  const page = !list.isError && Array.isArray(list.data?.results) && list.data.results.every(row => matchesGatewayReview(row, invoiceId))
    && (list.data.next_cursor === null || feesUuid(list.data.next_cursor)) ? list.data : undefined;
  const describe = (item: FeesGatewayReview) => `${eventMoney(item.amount_paise)}${item.provider_payment_id ? `\nProvider reference ${item.provider_payment_id}` : ''}`;
  const receiptStatus = (item: FeesGatewayReview) => item.payment_id ? 'Owning receipt linked' : 'Receipt not established';

  return <Section title="Provider payments to reconcile">
    <Notice message="These captures need Finance review after the balance changed. Verify the provider record before collecting again." />
    {orderId ? <>
      {feesUuid(orderId) && exact.isPending ? <Loading /> : exactRow
        ? <Row title="Captured payment needs reconciliation" detail={describe(exactRow)} status={receiptStatus(exactRow)} />
        : <Empty title="This provider payment is unavailable for reconciliation" onRetry={exact.isError ? () => void exact.refetch() : undefined} />}
      <ControlButton title="Back to provider payments" onPress={() => onChange({ order: '', invoice: '', invoice_id: '' })} />
    </> : <>
      <SearchField label="Find provider payments" placeholder="Provider or invoice reference" value={draft} onChangeText={value => setDraft(value.slice(0, 80))}
        onSubmit={() => onChange({ gateway_search: draft.trim(), gateway_cursor: '' })}
        onClear={() => { setDraft(''); onChange({ gateway_search: '', gateway_cursor: '' }); }} />
      {list.isPending ? <Loading /> : !page ? <Empty title="Provider payments could not load" message={list.error?.message} onRetry={() => void list.refetch()} />
        : page.results.length > 0 ? <ListGroup>{page.results.map(item => <Row key={item.id}
          title={item.invoice_reference || 'Captured payment needs reconciliation'} detail={describe(item)} status={receiptStatus(item)}
          onPress={() => onChange({ order: item.id, invoice_id: item.invoice_id, invoice: '' })} />)}</ListGroup>
        : <Empty title={search ? 'No matching provider payments' : 'No provider payments awaiting reconciliation'} />}
      {cursor ? <ControlButton title="Latest provider payments" onPress={() => onChange({ gateway_cursor: '' })} /> : null}
      {page?.next_cursor ? <ControlButton title="Older provider payments" onPress={() => onChange({ gateway_cursor: page.next_cursor! })} /> : null}
    </>}
  </Section>;
}
