import { Component } from 'react';

export default class G2GRouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <div className="g2g-alert g2g-alert--error" role="alert">
          <p style={{ margin: '0 0 0.5rem' }}>
            This page didn&apos;t load correctly. Try refreshing, or start again from the home page.
          </p>
          <p className="g2g-field-hint" style={{ margin: 0 }}>
            {error?.message || 'Unknown error'}
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}