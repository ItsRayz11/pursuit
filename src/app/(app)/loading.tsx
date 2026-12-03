/** Shown the moment a page in the app is opened, while the server prepares it. Same rhythm as the real pages. */
export default function Loading() {
  return (
    <div className="skel" role="status" aria-label="Loading">
      <i className="h" />
      <i className="p" />
      <div className="row"><i className="tile" /><i className="tile" /><i className="tile" /><i className="tile" /></div>
      <i className="panel" />
    </div>
  );
}
