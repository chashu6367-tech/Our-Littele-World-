"use client";
import { motion } from "motion/react";
import { SignOutButton } from "@/components/SignOutButton";
import { InstallSettingsCard } from "@/components/InstallPrompt";
import { AppLockSection } from "./AppLockSection";
import { ProfileForm } from "./ProfileForm";
import { WorldForm } from "./WorldForm";
import type { RelationshipData } from "@/types/world";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.08 } } };
const rise = { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0 } };

export function SettingsView({ data }: { data: RelationshipData }) {
  const me = data.partners.find((p) => p.isMe);
  const partner = data.partners.find((p) => !p.isMe);
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="mx-auto max-w-2xl space-y-8 pt-2">
      <motion.header variants={rise}>
        <p className="eyebrow">Settings</p>
        <h1 className="mt-3 font-display text-4xl leading-tight sm:text-5xl">Make the world <span className="italic text-rose">yours</span>.</h1>
      </motion.header>

      <motion.section variants={rise} aria-labelledby="set-you" className="surface p-6 sm:p-8">
        <p className="eyebrow">Just you</p>
        <h2 id="set-you" className="mt-2 font-display text-2xl">Your profile</h2>
        <dl className="mt-5">
          <dt className="text-sm text-muted">Email</dt>
          <dd className="mt-1 break-all">{data.me.email ?? "Not available"}</dd>
          <dd className="mt-1 text-sm text-muted">Only you can see your email here.</dd>
        </dl>
        <ProfileForm meId={data.me.id} displayName={me?.displayName ?? null} />
      </motion.section>

      <motion.section variants={rise} aria-labelledby="set-us" className="surface p-6 sm:p-8">
        <p className="eyebrow">Both of you</p>
        <h2 id="set-us" className="mt-2 font-display text-2xl">Our world</h2>
        <p className="mt-2 text-muted">Shared with {partner?.displayName ?? "your partner"}. Either of you can change these, and changes show up for both of you.</p>
        <WorldForm worldId={data.world.id} name={data.world.name} date={data.world.relationshipStartDate} idPrefix="set" />
      </motion.section>

      <motion.section variants={rise} aria-labelledby="set-session" className="surface p-6 sm:p-8">
        <p className="eyebrow">This device</p>
        <h2 id="set-session" className="mt-2 font-display text-2xl">Session</h2>
        <p className="mt-2 text-muted">Signing out ends your session. Your world stays exactly as you left it.</p>
        <SignOutButton className="mt-4 -ml-4" />
        <AppLockSection userId={data.me.id} />
        <InstallSettingsCard />
      </motion.section>
    </motion.div>
  );
}
