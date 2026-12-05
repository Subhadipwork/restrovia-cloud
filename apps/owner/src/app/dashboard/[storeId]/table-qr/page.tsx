import PageContainer from '@/components/layout/page-container';
import { TableQrScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Table QR' };

export default async function TableQrPage({ params }: { params: Promise<{ storeId: string }> }) {
  const { storeId } = await params;
  return (
    <PageContainer
      pageTitle='Table QR'
      pageDescription='The QR codes on your tables: switch them on or off, replace them, and print cards.'
    >
      <TableQrScreen storeId={storeId} />
    </PageContainer>
  );
}
