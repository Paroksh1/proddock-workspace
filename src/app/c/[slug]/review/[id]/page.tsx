import type { Metadata } from "next";
import { ClientDossier } from "../../client-dossier";
import type { QueueParams } from "../queue";

export const metadata: Metadata = { title: "Review prospect" };

export default async function ReviewProspect({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<QueueParams & { version?: string }> }) {
  const { slug, id } = await params;
  return <ClientDossier slug={slug} id={id} sp={await searchParams} mode="review" />;
}
