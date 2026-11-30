import { getRelationship } from "@/lib/data/relationship";
import { SettingsView } from "@/features/settings/SettingsView";

export default async function SettingsPage() {
  const data = await getRelationship();
  return <SettingsView data={data} />;
}
