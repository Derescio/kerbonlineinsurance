import { Tag } from "#/components/display/Tag";

// Title ideas under "Give it a title" (6.7b, decisions 3 and 5; Figma 330:10181): a tap fills the
// title and focus stays on the chip, so a phone keyboard doesn't open. The chip matching the
// title shows as pressed.

export function TitleIdeas({
  ideas,
  title,
  onPick,
}: {
  ideas: string[];
  title: string;
  onPick: (idea: string) => void;
}) {
  if (ideas.length === 0) return null;
  return (
    <div role="group" aria-labelledby="review-title-ideas-label" className="review__ideas">
      <p id="review-title-ideas-label" className="review__ideas-label">
        Title ideas
      </p>
      <div className="review__tags">
        {ideas.map((idea) => (
          <Tag key={idea} selected={title === idea} onClick={() => onPick(idea)}>
            {idea}
          </Tag>
        ))}
      </div>
    </div>
  );
}
