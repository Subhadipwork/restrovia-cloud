import { SectionPage } from '@/components/layout/section-page';
import { TablePageScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Custom links' };

export default async function TableQrLinksPage({
  params
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return (
    <SectionPage
      wide
      eyebrow='Custom links'
      tone='sky'
      icon='link'
      title='Send guests where you want them'
      description='Add buttons to the table page for anything else: booking a table, ordering a cake or following you.'
      how={{
        title: 'Your own buttons.',
        intro: 'Up to six links, shown as buttons on the table page.',
        points: [
          {
            icon: 'link',
            title: 'Any link',
            text: 'Booking pages, catering forms, delivery apps or your website.'
          },
          {
            icon: 'adjustments',
            title: 'In your order',
            text: 'Links show in the order you add them, under Your links.'
          },
          {
            icon: 'qrcode',
            title: 'Always up to date',
            text: 'Change a link here and every table shows the new one.'
          }
        ]
      }}
    >
      <TablePageScreen storeId={storeId} part='links' />
    </SectionPage>
  );
}
