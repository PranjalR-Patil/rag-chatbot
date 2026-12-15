import { useRouter } from "next/router";
import { signIn } from "next-auth/react";

export default function Login() {
  const { query } = useRouter();
  return (
    <main className="login">
      <div className="login-card">
        <h1>AI Chat</h1>
        <p>Chat with Gemini, ask questions about your PDFs, and show it images.</p>
        {query.error && <p className="error">Sign-in failed. Please try again.</p>}
        <button className="btn primary" onClick={() => signIn("google", { callbackUrl: "/" })}>
          Sign in with Google
        </button>
      </div>
    </main>
  );
}
