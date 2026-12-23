import { Link } from 'react-router-dom';
import { Button, Card, EmptyState } from '../components/ui.jsx';

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        title="Page not found"
        action={
          <Link to="/dashboard">
            <Button variant="primary">Back to dashboard</Button>
          </Link>
        }
      >
        That address does not match anything in the app.
      </EmptyState>
    </Card>
  );
}
