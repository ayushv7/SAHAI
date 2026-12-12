import { Link } from 'react-router';
import { PageHeader } from '../components/PageHeader';

export function NotFound() {
  return (
    <>
      <PageHeader title="Page not found">
        <p className="lede">This address does not match any page in SAHA.</p>
      </PageHeader>
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </>
  );
}
