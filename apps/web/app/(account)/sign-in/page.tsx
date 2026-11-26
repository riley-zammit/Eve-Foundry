import type { Metadata } from "next";
import { AccountForm } from "../AccountForm";

export const metadata: Metadata = {
    title: "Sign in · Foundry",
};

export default function SignInPage() {
    return <AccountForm mode="sign-in" />;
}
