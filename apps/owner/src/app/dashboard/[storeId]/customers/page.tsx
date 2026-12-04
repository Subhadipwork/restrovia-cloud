import PageContainer from '@/components/layout/page-container';
import { StoreCustomersScreen } from '@/features/customers/store-customers';
import { StoreStatusBadge } from '@/features/stores/store-gate';

export const metadata = { title: 'Customers' };

export default async function CustomersPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <PageContainer
      pageTitle='Customers'
      pageDescription='Every customer the POS has sent, including ones since deleted there.'
      pageHeaderAction={<StoreStatusBadge storeId={storeId} />}
    >
      <StoreCustomersScreen storeId={storeId} />
    </PageContainer>
  );
}
