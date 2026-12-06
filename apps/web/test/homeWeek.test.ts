import { describe, expect, it } from "vitest";
import { findMyRoster } from "@/lib/homeWeek";

describe("findMyRoster", () => {
  const users = [
    { user_id: "u1", display_name: "NickC" },
    { user_id: "u2", display_name: "Rival" },
  ];
  const rosters = [
    { roster_id: 1, owner_id: "u2" },
    { roster_id: 7, owner_id: "u1" },
  ];
  it("matches the saved Sleeper username, ignoring case", () => {
    expect(findMyRoster(users, rosters, "nickc")).toBe(7);
  });
  it("returns null when there's no username or no match", () => {
    expect(findMyRoster(users, rosters, null)).toBeNull();
    expect(findMyRoster(users, rosters, "someone")).toBeNull();
  });
});
