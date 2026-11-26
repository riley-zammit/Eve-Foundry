import type { Metadata } from "next";
import { AccountForm } from "../AccountForm";

export const metadata: Metadata = {
    title: "Sign up · Foundry",
};

export default function SignUpPage() {
    return <AccountForm mode="sign-up" />;
}
