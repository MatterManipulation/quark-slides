import { Button, Icon, ProblemNotice, Tooltip } from "@matter/ui";
import { useEffect, useEffectEvent } from "react";

/** How long a notice that is no state (a refused Undo, a failed drop) stays unless put away. */
export const FLEETING_MS = 6000;

/** A failure the person can put away: its line, and a close at its end. Nothing while there is
 * none. `fleeting`, it also goes by itself after a few seconds. */
export function Dismissable({
  problem,
  dismiss,
  className,
  fleeting = false,
}: {
  problem: { message: string; guidance?: string | undefined } | undefined;
  dismiss(): void;
  className?: string;
  fleeting?: boolean;
}) {
  const away = useEffectEvent(dismiss);
  const key = problem ? `${problem.message}\0${problem.guidance ?? ""}` : undefined;
  useEffect(() => {
    if (key === undefined || !fleeting) return;
    const timer = setTimeout(away, FLEETING_MS);
    return () => clearTimeout(timer);
  }, [key, fleeting]);
  if (!problem) return null;
  return (
    <div className={`slides-dismissable ${className ?? ""}`}>
      <ProblemNotice problem={problem} />
      <Tooltip label="Dismiss">
        <Button
          size="xs"
          variant="ghost"
          aria-label="Dismiss"
          icon={<Icon name="close" />}
          onClick={dismiss}
        />
      </Tooltip>
    </div>
  );
}
