import { SectionPage } from '@/components/layout/section-page';
import { TablePageScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Design' };

export default async function TableQrDesignPage({
  params
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return (
    <SectionPage
      wide
      eyebrow='Design'
      tone='cyan'
      icon='palette'
      title='Customise your table page'
      description='This is what guests see first when they scan a table code. Add a cover photo, a logo and a tagline to make it yours.'
      how={{
        title: 'Your table page.',
        intro:
          'A welcome page for every table: your name, your colours and the buttons guests need.',
        points: [
          {
            icon: 'palette',
            title: 'Your brand',
            text: 'Your colour, logo and cover photo, so the page feels like your café.'
          },
          {
            icon: 'adjustments',
            title: 'The buttons you choose',
            text: 'Order, Call waiter, Wi-Fi, Google review and your own links, in the order you want.'
          },
          {
            icon: 'qrcode',
            title: 'Same code, new look',
            text: 'Change the page any time. Printed cards keep working.'
          }
        ]
      }}
    >
      <TablePageScreen storeId={storeId} part='design' />
    </SectionPage>
  );
}
