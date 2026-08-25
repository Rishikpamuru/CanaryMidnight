import { Link, NavLink, Route, Routes } from 'react-router-dom';

import { BoardPage } from './pages/BoardPage';
import { EmployeePage } from './pages/EmployeePage';
import { EmployerPage } from './pages/EmployerPage';
import { HomePage } from './pages/HomePage';
import { InvestigatorPage } from './pages/InvestigatorPage';

/**
 * There is no login here, and that is deliberate: a persona is not a role this
 * app grants, it is which agent process the page is talking to. Opening
 * /employer while only the employee agent is running gets you an error, not
 * privileges.
 */
export const App = () => (
  <>
    <nav className="topnav">
      <div className="topnav-inner">
        <div className="nav-section nav-section-left">
          <NavLink to="/board">Case board</NavLink>
          <NavLink to="/employer">Employer</NavLink>
        </div>
        <Link to="/" className="brand">
          Canary
        </Link>
        <div className="nav-section nav-section-right">
          <NavLink to="/employee">Employee</NavLink>
          <NavLink to="/investigator">Investigator</NavLink>
        </div>
      </div>
    </nav>

    <main>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/board" element={<BoardPage />} />
        <Route path="/employer" element={<EmployerPage />} />
        <Route path="/employee" element={<EmployeePage />} />
        <Route path="/investigator" element={<InvestigatorPage />} />
        <Route
          path="*"
          element={
            <div className="page">
              <h1>Not found</h1>
              <p className="muted">No such page.</p>
            </div>
          }
        />
      </Routes>
    </main>
  </>
);
