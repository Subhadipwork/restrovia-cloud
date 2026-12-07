import PageContainer from '@/components/layout/page-container';
import { LoyaltyScreen } from '@/features/stores/loyalty';

export const metadata = { title: 'Loyalty' };

export default async function LoyaltyPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <PageContainer
      pageTitle='Loyalty'
      pageDescription='Your stamp card: guests join from the table page and earn a stamp on every paid bill.'
    >
      <LoyaltyScreen storeId={storeId} />
    </PageContainer>
  );
}
