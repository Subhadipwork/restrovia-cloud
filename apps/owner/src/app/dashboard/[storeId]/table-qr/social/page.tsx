import { SectionPage } from '@/components/layout/section-page';
import { TablePageScreen } from '@/features/stores/table-qr';

export const metadata = { title: 'Google review & social links' };

export default async function TableQrSocialPage({
  params
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = await params;
  return (
    <SectionPage
      wide
      eyebrow='Reviews & social'
      tone='emerald'
      icon='star'
      title='Boost your Google reviews'
      description='Add your Google review link so guests can leave a review in one tap. Your social channels appear on the table page too.'
      how={{
        title: 'More reviews, less asking.',
        intro: 'Guests are most likely to review while they are still at the table.',
        points: [
          {
            icon: 'star',
            title: 'One-tap review',
            text: 'The Review us on Google button opens your review form straight away.'
          },
          {
            icon: 'share',
            title: 'Your channels',
            text: 'Instagram, Facebook, YouTube and Google Maps, as icons at the bottom of the page.'
          },
          {
            icon: 'shield',
            title: 'Fair to everyone',
            text: 'Every guest sees the review button: Google doesn’t allow asking only happy guests.'
          }
        ]
      }}
    >
      <TablePageScreen storeId={storeId} part='social' />
    </SectionPage>
  );
}
