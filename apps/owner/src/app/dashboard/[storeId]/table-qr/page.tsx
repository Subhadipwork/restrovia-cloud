import { SectionPage } from '@/components/layout/section-page';
import { TableQrScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Tables & QR codes' };

export default async function TableQrPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <SectionPage
      wide
      eyebrow='Table QR'
      tone='orange'
      icon='armchair'
      title='Your tables and their QR codes'
      description='Add your tables, print a QR card for each one, and switch a code off whenever you need to.'
      how={{
        title: 'Table QR, in short.',
        intro:
          'Every table gets its own QR code. Guests scan it to see your table page, order and call staff, and the POS knows which table it came from.',
        points: [
          {
            icon: 'qrcode',
            title: 'One code per table',
            text: 'Each table and the counter has its own code, so orders arrive on the POS with the right table.'
          },
          {
            icon: 'media',
            title: 'Print cards',
            text: 'Tick the tables you want and print their cards, ready to stand on the table.'
          },
          {
            icon: 'shield',
            title: 'Replace a code',
            text: 'If a card is copied or lost, replace its code. The old card stops working straight away.'
          },
          {
            icon: 'laptop',
            title: 'Your POS does the work',
            text: 'Changes made here go to your POS, which keeps the floor plan and seating.'
          }
        ]
      }}
    >
      <TableQrScreen storeId={storeId} />
    </SectionPage>
  );
}
