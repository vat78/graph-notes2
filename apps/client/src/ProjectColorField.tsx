export function ProjectColorField({
  value,
  inheritedColor,
  onChange,
}: {
  value?: string;
  inheritedColor?: string;
  onChange: (color: string | undefined) => void;
}) {
  const color = value ?? inheritedColor ?? '#8fc9ae';
  return (
    <div className="project-color-field">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={value !== undefined}
          onChange={(event) => onChange(event.target.checked ? color : undefined)}
        />
        Свой цвет проекта
      </label>
      {(value || inheritedColor) && (
        <input
          type="color"
          aria-label="Цвет проекта"
          title={value ? 'Цвет проекта' : 'Цвет родительского проекта'}
          value={color}
          disabled={value === undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
