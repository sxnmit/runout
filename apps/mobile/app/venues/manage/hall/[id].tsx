// /venues/manage/hall/<id>: edit a hall page (its public listing) on the phone: where it is,
// its hours, tables, contact, photos and about, and whether the finder shows it. Only its owner
// (or a Runout admin) gets the form; anyone else sees that they can't change it. The same form
// and checks as the web editor (@runout/api/venue-form; the server names the field that's
// wrong). Below it, the leagues that name the hall, each with Remove (components/hall-tools/
// hall-leagues.tsx, as on the web). Posting events, linking the venue account behind its plans
// and deleting the page are on the web; the screen opens it. Steps: lib/hall-tools/hall-page.ts.
import { router, useLocalSearchParams } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { ExternalLink } from "lucide-react-native";
import { use } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TABLE_SIZES, TABLE_SIZE_LABELS, WEEKDAYS, type TableSize } from "@runout/domain/venue-finder";
import type { VenueForm } from "@runout/api/venue-form";
import { CheckRow, Field } from "@/components/account/parts";
import { HallLeagues } from "@/components/hall-tools/hall-leagues";
import { NotReady, Notice, Section, Stale } from "@/components/hall-tools/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { screenTopPadding } from "@/lib/back";
import { createHallPage, looseProblem, problemFor, type HallPageState } from "@/lib/hall-tools/hall-page";
import { hallDeps, useHall } from "@/lib/hall-tools/use-hall";
import { webUrl } from "@/lib/links";

const TEXT_FIELDS: { key: "name" | "addressLine" | "city" | "region" | "postalCode"; label: string; auto?: "street-address" | "postal-code" }[] = [
  { key: "name", label: "Hall name" },
  { key: "addressLine", label: "Street address", auto: "street-address" },
  { key: "city", label: "City" },
  { key: "region", label: "Province or state" },
  { key: "postalCode", label: "Postal code", auto: "postal-code" },
];

export default function EditHallScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const hallId = String(id ?? "");
  const insets = useSafeAreaInsets();
  const headerShown = use(HeaderShownContext);
  const { state, act } = useHall<HallPageState, ReturnType<typeof createHallPage>>((emit) => createHallPage({ ...hallDeps(), hallId }, emit));
  const { load, form, busy, said, problem } = state;
  const top = { paddingTop: screenTopPadding(headerShown, insets.top) };

  if (load.kind !== "ready" || !form) {
    return (
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 pb-8" contentContainerStyle={top}>
          <Text variant="h1">Edit hall page</Text>
          <NotReady load={load.kind === "ready" ? { kind: "loading" } : load} what="this hall page" onRetry={() => void act.load()} />
        </ScrollView>
      </View>
    );
  }

  const v = load.data.venue;
  const at = (field: string) => problemFor(problem, field);
  const set = (patch: Partial<VenueForm>) => act.change(patch);
  const loose = looseProblem(problem);

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 pb-8" contentContainerStyle={top} keyboardShouldPersistTaps="handled">
        <View className="gap-1">
          <Text variant="caption">Hall page</Text>
          <Text variant="h1">{v.name}</Text>
        </View>
        <Stale text={load.stale} />
        <Notice said={said} problem={loose ? { message: loose, field: null } : null} />

        <Card className={v.hidden ? "border-status-caution" : undefined}>
          <CardHeader>
            <CardTitle>{v.hidden ? "Hidden from the finder" : "Listed in the finder"}</CardTitle>
            <CardDescription>{v.hidden ? "Only you and Runout admins can see this page." : "Anyone can find this page."}</CardDescription>
          </CardHeader>
          <CardContent className="flex-row flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onPress={() => void act.setHidden(!v.hidden)}>
              <Text>{v.hidden ? "List it again" : "Hide from the finder"}</Text>
            </Button>
            <Button variant="ghost" size="sm" onPress={() => router.push(`/venues/${encodeURIComponent(v.id)}` as never)}>
              <Text>See the public page</Text>
            </Button>
          </CardContent>
        </Card>

        <Section title="Where">
          {TEXT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} value={form[f.key]} autoComplete={f.auto} onChangeText={(t) => set({ [f.key]: t } as Partial<VenueForm>)} problem={at(f.key)} />
          ))}
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Field label="Latitude" value={form.latitude} keyboardType="numbers-and-punctuation" onChangeText={(latitude) => set({ latitude })} problem={at("latitude")} />
            </View>
            <View className="flex-1">
              <Field label="Longitude" value={form.longitude} keyboardType="numbers-and-punctuation" onChangeText={(longitude) => set({ longitude })} problem={at("longitude")} />
            </View>
          </View>
          <Text variant="caption">Needed to show up in &quot;near me&quot; searches. In most map apps, press and hold on your door and copy the two numbers (like 43.6487, -79.3774).</Text>
        </Section>

        <Section title="Hours" detail="24-hour clock. A closing time earlier than the opening time runs past midnight (18:00 to 02:00).">
          {WEEKDAYS.map((day, i) => {
            const d = form.days[i];
            const setDay = (next: Partial<typeof d>) => set({ days: form.days.map((x, j) => (j === i ? { ...x, ...next } : x)) });
            return (
              <Card key={day}>
                <CardContent className="gap-3">
                  <CheckRow checked={d.open} onChange={(open) => setDay({ open })}>
                    <Text>{d.open ? `Open ${day}` : `${day}: closed`}</Text>
                  </CheckRow>
                  {d.open ? (
                    <View className="flex-row gap-3">
                      <View className="flex-1">
                        <Field label={`${day} opens`} value={d.from} keyboardType="numbers-and-punctuation" placeholder="12:00" onChangeText={(from) => setDay({ from })} />
                      </View>
                      <View className="flex-1">
                        <Field label={`${day} closes`} value={d.to} keyboardType="numbers-and-punctuation" placeholder="23:00" onChangeText={(to) => setDay({ to })} />
                      </View>
                    </View>
                  ) : null}
                  {at(`hours.${i}`) ? (
                    <Text className="text-small text-destructive" role="alert">
                      {at(`hours.${i}`)}
                    </Text>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
          {problem?.field === "hours" ? (
            <Text className="text-small text-destructive" role="alert">
              {problem.message}
            </Text>
          ) : null}
          <Field label="Time zone" value={form.timezone} autoCapitalize="none" autoCorrect={false} onChangeText={(timezone) => set({ timezone })} problem={at("timezone")} hint="Like America/Toronto." />
        </Section>

        <Section title="Tables">
          <View className="flex-row flex-wrap gap-3">
            {TABLE_SIZES.map((s: TableSize) => (
              <View key={s} className="min-w-36 flex-1">
                <Field label={TABLE_SIZE_LABELS[s]} value={form.tables[s]} keyboardType="number-pad" onChangeText={(n) => set({ tables: { ...form.tables, [s]: n } })} problem={at(`tables.${s}`)} />
              </View>
            ))}
          </View>
          {problem?.field === "tables" ? (
            <Text className="text-small text-destructive" role="alert">
              {problem.message}
            </Text>
          ) : null}
        </Section>

        <Section title="Contact and photos" detail="Everything here is shown to the public. Use the hall's phone and email, not a personal one.">
          <Field label="Phone" value={form.phone} keyboardType="phone-pad" onChangeText={(phone) => set({ phone })} problem={at("phone")} />
          <Field label="Email" value={form.email} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} onChangeText={(email) => set({ email })} problem={at("email")} />
          <Field label="Website (https://...)" value={form.website} keyboardType="url" autoCapitalize="none" autoCorrect={false} onChangeText={(website) => set({ website })} problem={at("website")} />
          <Field
            label="Photo addresses, one per line (https://..., up to 8)"
            value={form.photos}
            multiline
            numberOfLines={3}
            autoCapitalize="none"
            autoCorrect={false}
            className="min-h-24"
            onChangeText={(photos) => set({ photos })}
            problem={at("photos")}
            hint="Runout saves only the addresses. Use pictures you have the right to share."
          />
          <Field label="About" value={form.about} multiline numberOfLines={4} className="min-h-28" onChangeText={(about) => set({ about })} problem={at("about")} />
        </Section>

        {loose ? (
          <Text className="text-small text-destructive" role="alert">
            {loose}
          </Text>
        ) : null}
        <Button disabled={busy} onPress={() => void act.save()}>
          <Text>{busy ? "Saving" : "Save changes"}</Text>
        </Button>

        <HallLeagues hallId={v.id} />

        <Card>
          <CardContent className="gap-3">
            <Text variant="muted">Posting events, linking the venue account behind your membership plans, and deleting the page are on the Runout website.</Text>
            <Button variant="outline" className="self-start" onPress={() => void Linking.openURL(webUrl(`/venues/manage/${encodeURIComponent(v.id)}`))}>
              <Icon as={ExternalLink} size={18} />
              <Text>Open on the web</Text>
            </Button>
          </CardContent>
        </Card>
      </ScrollView>
    </View>
  );
}
