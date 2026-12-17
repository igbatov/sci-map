const palette = [
  { backgroundColor: "#FFFFFF", color: undefined },
  { backgroundColor: "#FFFFFF", color: undefined },
  { backgroundColor: "#FCFCF9", color: "undefined" },
  { backgroundColor: "#F6F8F0", color: "undefined" },
  { backgroundColor: "#E5E9D3", color: "undefined" },
  { backgroundColor: "#DCE2C4", color: "undefined" }
];

// Overall ratings are averages. Use the nearest step for both views.
export function ratingColors(overall = 0) {
  return palette[Math.round(overall)] ?? palette[0];
}
