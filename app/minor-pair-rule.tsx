type PairRule = {
  options: { context: string; course_codes: string[] }[];
  note: string;
};

export default function MinorPairRule({ rule, context }: { rule: PairRule; context: string | null }) {
  return <div className="minor-pair-rule">
    <p><strong>Complete one intact pair</strong></p>
    <ul>{rule.options.map((option) => <li key={option.context}>
      <strong>{option.context === "science" ? "Science" : "Engineering"}</strong> · {option.course_codes.join(" + ")}
    </li>)}</ul>
    <p>{rule.note}</p>
    {!context && <p>Pair applicability is not automatically verified for this program. Confirm with TMU.</p>}
  </div>;
}
