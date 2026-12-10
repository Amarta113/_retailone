import ManageStorePage from "@/components/product/ManageStorePage";

export default async function StoreDashboardPage({ params }: PageProps<"/dashboard/stores/[slug]">) {
  const { slug } = await params;
  return <ManageStorePage slug={slug} />;
}
