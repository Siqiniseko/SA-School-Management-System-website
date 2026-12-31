import React from "react";
import { useListVirtualClasses } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CalendarClock, Video } from "lucide-react";

export default function LearnerVirtualClasses() {
  const { data, isLoading } = useListVirtualClasses(undefined, {
    query: { queryKey: ["learner-virtual-classes"], refetchInterval: 60_000 },
  });

  const upcoming = (data ?? [])
    .filter((c) => c.status === "live" || c.status === "scheduled")
    // Hide sessions the teacher never marked as completed
    .filter((c) => c.status === "live" || Date.parse(c.scheduledAt) + c.durationMinutes * 60_000 > Date.now())
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">Virtual Classes</h1>
      {isLoading ? (
        <Skeleton className="h-44 rounded-xl" />
      ) : upcoming.length === 0 ? (
        <Card><CardContent className="py-12 text-center text-muted-foreground">No upcoming virtual classes</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {upcoming.map((c) => (
            <Card key={c.id}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Video className="h-4 w-4 text-primary" /> {c.title}
                  {c.status === "live" && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">Live now</span>}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {c.description && <p className="text-muted-foreground">{c.description}</p>}
                <p className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-muted-foreground" />
                  {new Date(c.scheduledAt).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })} · {c.durationMinutes} min
                </p>
                <p className="text-muted-foreground">{[c.subjectName, c.teacherName].filter(Boolean).join(" · ")}</p>
                <Button asChild variant={c.status === "live" ? "default" : "outline"}>
                  <a href={c.meetingUrl} target="_blank" rel="noopener noreferrer">Join class</a>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
