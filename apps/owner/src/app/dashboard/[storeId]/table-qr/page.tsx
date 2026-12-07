import PageContainer from '@/components/layout/page-container';
import { TableQrScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Table QR' };

export default async function TableQrPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <PageContainer
      pageTitle='Table QR'
      pageDescription='Your tables and their QR codes: add and edit tables, print cards, and choose what guests can do.'
    >
      <TableQrScreen storeId={storeId} />
    </PageContainer>
  );
}
