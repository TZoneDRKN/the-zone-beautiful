import React from "react";

interface Props {
    title: string;
}

export const Card: React.FC<Props> = ({ title }) => {
    return (
        <section className="card">
            <h1>{title}</h1>
        </section>
    );
};
