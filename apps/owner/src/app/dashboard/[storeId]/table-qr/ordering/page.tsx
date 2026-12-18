import { SectionPage } from '@/components/layout/section-page';
import { TableQrOrderingScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Ordering' };

export default async function TableQrOrderingPage({
  params
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return (
    <SectionPage
      eyebrow='Ordering'
      tone='amber'
      icon='ordering'
      title='What guests can do after they scan'
      description='Let guests order from their phone or only browse the menu, choose whether they can call a waiter or ask for the bill, and pick how the menu looks.'
      how={{
        title: 'Ordering, your way.',
        intro: 'Decide how much guests can do from the table, and keep control of who can order.',
        points: [
          {
            icon: 'ordering',
            title: 'Order or browse',
            text: 'Guests can send orders to the POS, or only look at the menu.'
          },
          {
            icon: 'armchair',
            title: 'Only tables in use',
            text: 'A table can order once staff seat the guests, so nobody orders from an empty table.'
          },
          {
            icon: 'notification',
            title: 'Call a waiter, ask for the bill',
            text: 'Guests tap a button and the POS shows the request at once.'
          }
        ]
      }}
    >
      <TableQrOrderingScreen storeId={storeId} />
    </SectionPage>
  );
}
