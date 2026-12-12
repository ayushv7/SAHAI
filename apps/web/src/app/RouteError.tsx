import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { PageHeader } from '../components/PageHeader';

export function RouteError() {
  const error = useRouteError();
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'Unknown error';
  return (
    <>
      <PageHeader title="Something went wrong" />
      <div className="status status--error" role="alert">
        <p>{detail}</p>
        <p>
          <Link to="/">Go to the home page</Link>
        </p>
      </div>
    </>
  );
}
