import { SectionPage } from '@/components/layout/section-page';
import { TablePageScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Wi-Fi' };

export default async function TableQrWifiPage({
  params
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return (
    <SectionPage
      wide
      eyebrow='Wi-Fi'
      tone='violet'
      icon='wifi'
      title='Get guests online in seconds'
      description='Guests see your Wi-Fi on the table page and join without asking staff for the password.'
      how={{
        title: 'Wi-Fi, without the hassle.',
        intro:
          'Guests join your Wi-Fi when they scan the table code. No passwords to read out, no signs to print.',
        points: [
          {
            icon: 'wifi',
            title: 'One-tap Wi-Fi',
            text: 'Guests join your network without typing the password.'
          },
          {
            icon: 'qrcode',
            title: 'Part of the table code',
            text: 'The same code that opens the menu shares your Wi-Fi. No extra cards.'
          },
          {
            icon: 'settings',
            title: 'Set it once',
            text: 'Enter your network name and password here. The POS does the rest.'
          }
        ]
      }}
    >
      <TablePageScreen storeId={storeId} part='wifi' />
    </SectionPage>
  );
}
