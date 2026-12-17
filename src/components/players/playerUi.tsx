import type { CommandIssue } from "../../domain/commands/result";

export function CommandIssues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => (
        <p key={`${issue.path}-${index}`}>
          {issue.path ? <b>{issue.path}: </b> : null}
          {issue.message}
        </p>
      ))}
    </div>
  );
}
