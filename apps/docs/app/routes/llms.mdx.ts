import type { LoaderFunctionArgs } from "react-router";
import { docsLlms } from "@/lib/source";

export async function loader({ request }: LoaderFunctionArgs) {
  const pathname = new URL(request.url).pathname.slice("/llms.mdx".length);
  return (await docsLlms.serve(pathname)) ?? new Response(null, { status: 404 });
}
