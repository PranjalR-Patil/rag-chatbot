// Kept from the starter: /chat/<documentId> now simply opens the conversation that
// holds that document. The lookup is scoped to the signed-in user.
import { getServerSession } from "next-auth/next";
import { authOptions } from "../../lib/auth";
import { query } from "../../lib/db";
import { isUuid } from "../../lib/validation";

export async function getServerSideProps({ req, res, params }) {
  const session = await getServerSession(req, res, authOptions);
  if (!session?.user?.id) return { redirect: { destination: "/login", permanent: false } };
  if (!isUuid(params.docId)) return { notFound: true };
  const { rows } = await query("SELECT conversation_id FROM documents WHERE id=$1 AND user_id=$2", [params.docId, session.user.id]);
  if (!rows[0]) return { notFound: true };
  return { redirect: { destination: `/?c=${rows[0].conversation_id}`, permanent: false } };
}

export default function ChatDocRedirect() {
  return null;
}
