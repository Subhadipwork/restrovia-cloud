import PageContainer from '@/components/layout/page-container';
import { BrandCustomersScreen } from '@/features/customers/brand-customers';

export const metadata = { title: 'All customers' };

export default function AllCustomersPage() {
  return (
    <PageContainer
      pageTitle='All customers'
      pageDescription='Customers of the outlets that share a customer list, counted once each.'
    >
      <BrandCustomersScreen />
    </PageContainer>
  );
}
