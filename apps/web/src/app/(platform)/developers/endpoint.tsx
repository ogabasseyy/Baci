export function Endpoint({ children }: { children: string }) {
  const [verb, ...rest] = children.split(' ');
  return (
    <code data-verb={verb} className="break-all">
      <span>{verb}</span> {rest.join(' ')}
    </code>
  );
}
