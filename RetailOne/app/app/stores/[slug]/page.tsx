import ChatClient from "@/components/product/ChatClient";

export default async function StorePage({ params }: PageProps<"/stores/[slug]">) {
  const { slug } = await params;
  return <ChatClient slug={slug} />;
}
