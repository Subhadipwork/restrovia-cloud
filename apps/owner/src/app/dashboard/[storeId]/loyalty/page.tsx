import { SectionPage } from '@/components/layout/section-page';
import { LoyaltyScreen } from '@/features/stores/loyalty';

export const metadata = { title: 'Loyalty' };

export default async function LoyaltyPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <SectionPage
      eyebrow='Loyalty'
      tone='rose'
      icon='gift'
      title='Keep guests coming back'
      description='Your stamp card: guests join from the table page or a receipt QR and earn a stamp on every paid bill.'
      how={{
        title: 'A stamp card that runs itself.',
        intro:
          'No paper cards to lose. Guests join with their number and the POS adds stamps when they pay.',
        points: [
          {
            icon: 'qrcode',
            title: 'Join from the table or receipt',
            text: 'Guests join from the table page, or scan the QR after paying at the counter.'
          },
          {
            icon: 'gift',
            title: 'Rewards on the POS',
            text: 'When a reward is ready, staff see it on the payment screen and apply it in one tap.'
          },
          {
            icon: 'teams',
            title: 'See your members',
            text: 'Every member is on the Customers page, with their stamps and rewards.'
          }
        ]
      }}
    >
      <LoyaltyScreen storeId={storeId} />
    </SectionPage>
  );
}
