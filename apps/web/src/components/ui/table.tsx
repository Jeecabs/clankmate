import * as React from "react";

import { cn } from "~/lib/utils";

function Table({
  className,
  layout = "auto",
  scroll = "self",
  ...props
}: React.ComponentProps<"table"> & {
  /** "fixed" sizes columns by `colgroup`, and scrolls below the parent's `--table-min-width`. */
  layout?: "auto" | "fixed";
  /**
   * `page` leaves scrolling to the page, so a sticky header sticks to the page's scroll area. The
   * table must then fit its width: anything wider is clipped.
   */
  scroll?: "self" | "page";
}) {
  return (
    <div
      data-slot="table-container"
      className={cn("relative w-full", scroll === "self" ? "overflow-x-auto" : "overflow-x-clip")}
    >
      <table
        data-slot="table"
        className={cn(
          "w-full caption-bottom text-xs",
          layout === "fixed" && "min-w-(--table-min-width) table-fixed",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({
  className,
  sticky = false,
  ...props
}: React.ComponentProps<"thead"> & {
  /** Keeps the header in view; set `top` on the call site when the scroll area has a top inset. */
  sticky?: boolean;
}) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        // A collapsed table's borders scroll away with the body, so the stuck header draws its own.
        sticky && "sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--color-border)]",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell };
